// Ingestion: Daily Report (LAWRENCE STING C20 style)
// File: Báo cáo công việc C20 ngày 23.5.2021.xlsx — each sheet = 1 day
// PG-only. Mô hình A wizard.
import { getDb, withClientTx } from '../../db/index.js';
import { fieldFromDbError } from './failures.js';
import { readSheet, readWorkbook, toDate, toInt, toFloat, toText } from '../../lib/excel.js';
import { toProgressPct } from '../../lib/progress-presentation.js';
import { isDailyReportEditable, dailyReportLocked } from '../../lib/daily-report-status.js';

function parseSheetDate(sheetName) {
  const m = sheetName.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (!m) return null;
  const [, d, mo, y] = m;
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

function parseWorkItems(rows) {
  const items = [];
  let parentIndex = null;
  for (let r = 27; r <= 37; r++) {
    const row = rows[r] || [];
    const tt = toInt(row[0]);
    const name = toText(row[1]);
    const blocker = toText(row[2]);
    if (tt && name && !/Tổng cộng|^Total$/i.test(name)) {
      // Remember THIS row's index: the child below must point at the parent,
      // not at `items.length - 1` (which is the previous SIBLING once one child
      // has been pushed). Parent rows carry no parent_index themselves.
      parentIndex = items.length;
      items.push({ parent_index: null, ordinal: tt, name_vi: name, blocker_notes: blocker, system_type: null, manpower_rate: null, start_date: null, finish_date: null, lost_days: null, progress_pct: null, parent_id: null });
    }
    const subTT = toInt(row[7]);
    const subName = toText(row[8]);
    if (subName) {
      items.push({
        parent_index: parentIndex,
        parent_id: null,  // resolved during commit
        ordinal: subTT,
        name_vi: subName,
        blocker_notes: null,
        system_type: name && /MECHANICAL/i.test(name) ? 'MECHANICAL' : (name && /ELECTRICAL/i.test(name) ? 'ELECTRICAL' : null),
        manpower_rate: toFloat(row[10]),
        start_date: toDate(row[11]),
        finish_date: toDate(row[12]),
        lost_days: toInt(row[13]),
        progress_pct: toFloat(row[14]),
      });
    }
  }
  return items;
}

function parseMaterials(rows) {
  const items = [];
  for (let r = 42; r <= 57; r++) {
    const row = rows[r] || [];
    const subTT = toInt(row[7]);
    const name = toText(row[8]);
    if (name) {
      items.push({
        ordinal: subTT, name_vi: name,
        start_date: toDate(row[11]), finish_date: toDate(row[12]),
        lost_days: toInt(row[13]), progress_pct: toFloat(row[14]),
      });
    }
  }
  return items;
}

function parseManpower(rows) {
  const items = [];
  for (let r = 63; r <= 82; r++) {
    const row = rows[r] || [];
    const role = toText(row[10]);
    if (role) items.push({ role_name: role, cumulative_qty: toInt(row[19]), today_qty: toInt(row[25]), consumed_qty: toInt(row[31]) });
  }
  return items;
}

function parseAcceptance(rows) {
  const items = [];
  for (let r = 63; r <= 77; r++) {
    const row = rows[r] || [];
    const tt = toInt(row[0]);
    if (tt) {
      const raw = toInt(row[2]);
      items.push({ ordinal: tt, acceptance_type: 'material', status: raw === 0 ? null : raw });
    }
  }
  return items;
}

export async function parse(filePath, projectId) {
  const wb = readWorkbook(filePath);
  const sheets = [];
  for (const sheetName of wb.SheetNames) {
    const reportDate = parseSheetDate(sheetName);
    if (!reportDate) continue;
    const rows = readSheet(filePath, sheetName);
    sheets.push({
      sheet: sheetName,
      report_date: reportDate,
      prepared_by: toText(rows[1]?.[24]) || null,
      work_items: parseWorkItems(rows),
      materials: parseMaterials(rows),
      manpower: parseManpower(rows),
      acceptance: parseAcceptance(rows),
    });
  }
  return { sheets, totalRows: sheets.reduce((s, x) => s + x.work_items.length + x.materials.length + x.manpower.length + x.acceptance.length, 0) };
}

export async function commit(parsed, projectId) {
  const db = getDb();
  const report = { doc_type: 'daily_report', sheets: [], total: { ok: 0, errors: 0 } };

  for (const sheet of parsed.sheets) {
    // One transaction per sheet. Previously the parent upsert, the destructive
    // DELETE of six child tables and every insert each ran on their own pooled
    // connection, so a mid-way failure left the report row with 0 or partial
    // children and the previous day's data already gone.
    try {
      await withClientTx(async (db) => {
      // `prepared_by` là người **lập** báo cáo — ứng dụng gán tay
      // (`routes/daily.js:77`), và nó đi ra báo cáo Excel (`routes/export.js:27`).
      // Sheet chỉ là bản nháp, nên không được ghi đè giá trị đã có. `setCols`
      // tường minh theo tiền lệ `shop_drawing.js:213`.
      // Cùng luật khoá với route: báo cáo ngoài DRAFT/REJECTED thì không nạp lại.
      // Kiểm **trước** upsert và trước mọi DELETE dòng con, trong cùng transaction,
      // và khoá dòng bằng FOR UPDATE để trạng thái không đổi giữa lúc kiểm và lúc ghi.
      // `IS DISTINCT FROM` (không phải `<>`) để dòng status NULL cũng bị khoá thay vì
      // lọt lưới rồi bị nhân bản (D2).
      const existing = await db.prepare(
        `SELECT id, status FROM daily_reports
          WHERE project_id = ? AND report_date = ? AND status IS DISTINCT FROM 'CLOSED'
          FOR UPDATE`,
      ).getAsync(projectId, sheet.report_date);
      if (existing && !isDailyReportEditable(existing.status)) throw dailyReportLocked(existing.status);

      // `conflictWhere` phải trùng khít predicate của unique index một phần
      // (9999bx): status NULL-safe. `status <> 'CLOSED'` trả NULL khi status NULL
      // nên cả ON CONFLICT lẫn index đều bỏ qua dòng đó.
      const reportUpsert = await db.upsert('daily_reports',
        { conflictCols: ['project_id', 'report_date'], conflictWhere: "status IS DISTINCT FROM 'CLOSED'", setCols: ['source_sheet_name'] },
        { project_id: projectId, report_date: sheet.report_date, prepared_by: sheet.prepared_by, source_sheet_name: sheet.sheet }
      );
      const dailyReportId = reportUpsert.lastInsertRowid;

      // Idempotency: xoá con — NHƯNG chỉ bảng mà sheet thực sự cung cấp dòng.
      //
      // Trước đây xoá cả sáu bảng vô điều kiện. Hai hậu quả đo được:
      //
      //  • `daily_safety` và `daily_recommendations` **không hề** được nạp từ sheet
      //    (không có `INSERT` nào trong repo) nhưng vẫn bị xoá ⇒ mỗi lần nạp lại
      //    file xoá sạch những gì người dùng nhập trong ứng dụng, và **không có
      //    gì để khôi phục** vì sheet không bao giờ chứa dữ liệu đó.
      //  • `daily_manpower` được cả sheet lẫn ứng dụng ghi vào
      //    (`routes/daily.js:111` là đường công nhân nhập tay) nên xoá vô điều
      //    kiện là xoá luôn công sức hiện trường.
      //
      // Nguyên tắc giống `material_supply.js`: **sheet không nói gì thì đừng xoá
      // thứ ứng dụng đang giữ**. Bảng không có dòng trong sheet thì giữ nguyên
      // dữ liệu cũ.
      const fromSheet = [
        ['daily_work_items', sheet.work_items?.length],
        ['daily_materials', sheet.materials?.length],
        ['daily_manpower', sheet.manpower?.length],
        ['daily_acceptance', sheet.acceptance?.length],
      ].filter(([, n]) => Number(n) > 0).map(([tbl]) => tbl);
      // `daily_safety` / `daily_recommendations` cố ý KHÔNG nằm trong danh sách:
      // sheet không bao giờ cung cấp chúng nên không được phép xoá.
      let keptLinkedWorkItems = 0;
      for (const tbl of fromSheet) {
        if (tbl !== 'daily_work_items') {
          await db.prepare(`DELETE FROM ${tbl} WHERE daily_report_id = ?`).runAsync(dailyReportId);
          continue;
        }
        // Dòng do ứng dụng nhập có `progress_entry_id`: xoá nó không xoá progress
        // entry (FK chỉ SET NULL) mà chỉ **cắt liên kết nguồn** — tiến độ còn số
        // nhưng không còn dòng báo cáo nào sinh ra nó. Sheet Excel không đại diện
        // cho các dòng đó, nên giữ lại và chỉ thay các dòng chưa nối.
        const linked = await db.prepare(
          'SELECT count(*)::int AS n FROM daily_work_items WHERE daily_report_id = ? AND progress_entry_id IS NOT NULL',
        ).getAsync(dailyReportId);
        keptLinkedWorkItems = Number(linked?.n || 0);
        await db.prepare('DELETE FROM daily_work_items WHERE daily_report_id = ? AND progress_entry_id IS NULL').runAsync(dailyReportId);
      }

      let ok = 0, errors = 0;
      const failures = [];
      const fail = (row, ref, message, keep = {}) => {
        errors++;
        failures.push({
          sheet: sheet.sheet, row, field: fieldFromDbError(message),
          message: String(message || 'unknown error'), ref, ...keep, error: String(message || 'unknown error'),
        });
      };
      // Work items: insert all, then update parent_id.
      // NOTE: mapped to the REAL daily_work_items schema
      // (blocker_notes/system_type/manpower_rate/start/finish/lost_days never
      //  existed as columns — every daily commit used to fail 100%).
      const insertedIds = [];
      for (const [wiIdx, item] of sheet.work_items.entries()) {
        try {
          const notes = [item.blocker_notes, item.manpower_rate != null ? `rate ${item.manpower_rate}` : null].filter(Boolean).join(' | ') || null;
          // Savepoint: một dòng hỏng **giết cả transaction** nếu không có, khiến mọi
          // dòng hợp lệ phía sau cũng mất và thông điệp chỉ ra "current transaction is
          // aborted" chứ không chỉ dòng lỗi. Đo 2026-09-28.
          const r = await db.savepoint(() => db.prepare(`
            INSERT INTO daily_work_items (daily_report_id, parent_id, ordinal, name_vi, system_vi, progress_pct, plan_start_date, plan_end_date, lag_days, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id
          `).getAsync(dailyReportId, null, item.ordinal, item.name_vi, item.system_type, item.progress_pct, item.start_date, item.finish_date, item.lost_days, notes));
          // Indexed by source row, NOT pushed: a failed row must leave a hole,
          // otherwise every later parent_index points one row off.
          // `RETURNING id` because in a transaction `runAsync` has no
          // lastInsertRowid (no implicit RETURNING there) — that was why every
          // parent_id stayed NULL.
          insertedIds[wiIdx] = Number(r.id);
          ok++;
        } catch (e) { fail(item.rowIndex ?? wiIdx + 1, item.name_vi || null, e.message, { ordinal: item.ordinal }); }
      }
      for (let i = 0; i < sheet.work_items.length; i++) {
        if (sheet.work_items[i].parent_index !== null && sheet.work_items[i].parent_index !== undefined) {
          const parentId = insertedIds[sheet.work_items[i].parent_index];
          if (parentId) {
            await db.prepare('UPDATE daily_work_items SET parent_id = ? WHERE id = ?').runAsync(parentId, insertedIds[i]);
          }
        }
      }
      for (const [mIdx, m] of sheet.materials.entries()) {
        try {
          const notes = [`STT ${m.ordinal ?? '?'}`, [m.start_date, m.finish_date].filter(Boolean).join('→') || null, m.lost_days != null ? `chậm ${m.lost_days} ngày` : null, m.progress_pct != null ? `${toProgressPct(m.progress_pct)}%` : null].filter(Boolean).join(' · ') || null;
          await db.savepoint(() => db.prepare(`
            INSERT INTO daily_materials (daily_report_id, name_vi, notes)
            VALUES (?, ?, ?)
          `).runAsync(dailyReportId, m.name_vi, notes));
          ok++;
        } catch (e) { fail(m.rowIndex ?? mIdx + 1, m.name_vi || null, e.message, { ordinal: m.ordinal }); }
      }
      for (const [mpIdx, m] of sheet.manpower.entries()) {
        try {
          const notes = [m.cumulative_qty != null ? `lũy kế ${m.cumulative_qty}` : null, m.consumed_qty != null ? `đã dùng ${m.consumed_qty}` : null].filter(Boolean).join(', ') || null;
          await db.savepoint(() => db.prepare(`
            INSERT INTO daily_manpower (daily_report_id, role_name_vi, headcount, notes)
            VALUES (?, ?, ?, ?)
          `).runAsync(dailyReportId, m.role_name, m.today_qty, notes));
          ok++;
        } catch (e) { fail(m.rowIndex ?? mpIdx + 1, m.role_name || null, e.message); }
      }
      for (const [aIdx, a] of sheet.acceptance.entries()) {
        try {
          await db.savepoint(() => db.prepare(`
            INSERT INTO daily_acceptance (daily_report_id, ordinal, name_vi, notes)
            VALUES (?, ?, ?, ?)
          `).runAsync(dailyReportId, a.ordinal, a.acceptance_type, a.status != null ? `status ${a.status}` : null));
          ok++;
        } catch (e) { fail(a.rowIndex ?? aIdx + 1, a.acceptance_type || null, e.message, { ordinal: a.ordinal }); }
      }
      // Rollup counts (FieldHome "N items · M manpower" reads these).
      // CHỌN CÁCH ĐẾM LẠI trong cùng transaction thay vì "giữ counter khi sheet
      // rỗng": sheet rỗng không xoá bảng nào (luật giữ dữ liệu ứng dụng ở trên),
      // nên số dòng thật còn lại mới là sự thật. Ghi số vừa chèn làm báo cáo
      // DRAFT có sẵn dữ liệu hiện 0/0/0 trong khi bảng vẫn 1/1/1.
      await db.prepare(
        `UPDATE daily_reports SET
           work_items_count = (SELECT count(*)::int FROM daily_work_items WHERE daily_report_id = $1),
           materials_count  = (SELECT count(*)::int FROM daily_materials  WHERE daily_report_id = $1),
           manpower_count   = (SELECT count(*)::int FROM daily_manpower   WHERE daily_report_id = $1),
           acceptance_count = (SELECT count(*)::int FROM daily_acceptance WHERE daily_report_id = $1)
         WHERE id = $1`,
      ).runAsync(dailyReportId);
      report.sheets.push({ sheet: sheet.sheet, status: errors ? 'PARTIAL' : 'OK', daily_report_id: dailyReportId, ok, errors, failures,
        ...(keptLinkedWorkItems ? { kept_linked_work_items: keptLinkedWorkItems } : {}) });
      report.total.ok += ok;
      report.total.errors += errors;
      });
    } catch (e) {
      // Khoá báo cáo là lỗi của cả lượt nạp, không phải lỗi từng dòng: phải ra
      // tới route để trả 409 DAILY_REPORT_LOCKED thay vì bị nuốt thành FAILED/200.
      if (e?.code === 'DAILY_REPORT_LOCKED') throw e;
      report.sheets.push({ sheet: sheet.sheet, status: 'FAILED', error: e.message });
      report.total.errors++;
    }
  }
  return report;
}

export async function ingestDailyReport(filePath, projectId) {
  const parsed = await parse(filePath, projectId);
  return await commit(parsed, projectId);
}
