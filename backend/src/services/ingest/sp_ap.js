// Supplier-AP import (MSA-S&P-CTY shape): material register + per-batch
// supplier payment columns → contracts → invoices → payment_requests → payments.
//
// ISOLATED by design: the only ingestor that writes money tables. Parse and
// commit are strict about chain integrity (every payment_request has an
// invoice, every invoice a contract); unknown amounts stay null rather than
// zero so unpaid ≠ paid-by-mistake.
import { getDb } from '../../db/index.js';
import { recordFailure } from './failures.js';
import { readSheet, readWorkbook, toText, toFloat, toDate } from '../../lib/excel.js';
import { norm } from '../../lib/classify.js';
import { locateMaterialHeader } from './material_supply.js';

function resolveZone(zoneCode) {
  if (!zoneCode) return { code: 'GEN-MAT', name: 'Material Supply - General' };
  return { code: zoneCode, name: zoneCode };
}

// Payment columns live right of the delivery block: contract value, advance,
// balance, dossier date, due forecast, due, actual-paid.
export function locatePaymentCols(rows, map) {
  if (!map) return null;
  const N = (v) => norm(v);
  // Band CHỈ gồm các dòng tiêu đề, **không gồm dòng dữ liệu**.
  //
  // Bản đầu lấy `headerRow … headerRow + 2` thẳng. Với sheet một dòng tiêu đề, dòng
  // `headerRow + 1` và `+ 2` là **dữ liệu** — và `findCol` quét cả chúng. Đo 2026-09-30:
  // cột `Status` chứa chữ `PAID` ở dòng dữ liệu đầu tiên, nên `paidCol` dò ra **giá trị
  // `"PAID"` tại cột 13** thay vì cột "Ngày TT thực tế" ở cột 21 ⇒ mọi dòng đều không có
  // ngày trả ⇒ `payments = 0`, trong khi `parse` vẫn ra 122 hạng mục và `commit` báo
  // `errors: 0`. Lỗi **im lặng và rất dễ nhầm là "không có dữ liệu trả"**.
  //
  // `map.dataStart` đã cho biết dòng dữ liệu bắt đầu ở đâu (do `locateMaterialHeader`
  // dò băng tiêu đề rồi chốt). Nên band = các dòng tiêu đề thật, vẫn hỗ trợ header nhiều
  // dòng nhưng không bao giờ đọc vào ô dữ liệu.
  const headerRows = Math.max(1, Math.min(3, (map.dataStart ?? map.headerRow + 3) - map.headerRow));
  const band = [];
  for (let k = 0; k < headerRows; k++) band.push(rows[map.headerRow + k] || []);
  const at = (rr, c) => N((band[rr] || [])[c]);
  const from = map.actualCol != null ? map.actualCol + 1 : 0;
  const findCol = (re, skipRe = null) => {
    for (let rr = 0; rr < band.length; rr++) {
      const brow = band[rr] || [];
      for (let c = from; c < brow.length + 10; c++) {
        const t = at(rr, c);
        if (re.test(t) && !(skipRe && skipRe.test(t))) return c;
      }
    }
    return null;
  };
  return {
    valueCol: findCol(/gia tri.*(hd|hop dong)|contract value|gia tri hop/),
    advanceCol: findCol(/tam ung|advance|tt hd/),
    balanceCol: findCol(/gia tri con lai|balance|con lai/),
    dossierCol: findCol(/giao day du ho so|dossier|ho so tt/),
    dueFcCol: findCol(/den han.*du kien|due.*forecast/),
    dueCol: findCol(/ngay den han|due/, /du kien|forecast/),
    paidCol: findCol(/ngay thuc te|thuc te tt|actual|paid/),
  };
}

function parsePay(row, pay) {
  if (!pay) return null;
  const num = (c) => (c != null ? toFloat(row[c]) : null);
  const dat = (c) => (c != null ? toDate(row[c]) : null);
  const out = {
    value: num(pay.valueCol), advance: num(pay.advanceCol), balance: num(pay.balanceCol),
    dossier_date: dat(pay.dossierCol), due_forecast: dat(pay.dueFcCol), due_date: dat(pay.dueCol), paid_date: dat(pay.paidCol),
  };
  return Object.values(out).some(v => v != null) ? out : null;
}

export async function parse(filePath, projectId, zoneCode) {
  const wb = readWorkbook(filePath);
  const { code, name } = resolveZone(zoneCode);
  const sheets = [];
  let skippedEmpty = 0;
  for (const sheetName of wb.SheetNames) {
    if (/^(foxz|sheet\d*)$/i.test(sheetName.trim())) continue;
    const rows = readSheet(filePath, sheetName);
    if (rows.length < 5) continue;
    const map = locateMaterialHeader(rows);
    if (!map) continue;
    const pay = locatePaymentCols(rows, map);
    const items = [];
    let current = null;
    for (let r = map.dataStart; r < rows.length; r++) {
      const row = rows[r] || [];
      const refRaw = toText(row[map.refCol]);
      const ref = refRaw ? refRaw.split(/\r?\n/)[0].trim() : null;
      const isParent = ref && /\d/.test(ref);
      const batchNo = map.batchCol != null ? toText(row[map.batchCol]) : null;
      const requestNo = map.requestNoCol != null ? toText(row[map.requestNoCol]) : null;
      const payment = parsePay(row, pay);
      const hasBatch = requestNo || payment;
      if (isParent) {
        const desc = map.descCol != null ? toText(row[map.descCol]) : null;
        const brand = row[map.brandCol] != null ? toText(row[map.brandCol]) : null;
        // ref-only label rows carry nothing — counted, not failures
        if (!desc && !brand && !hasBatch) { skippedEmpty++; continue; }
        current = {
          rowIndex: r + 1, ref_code: ref,
          description: map.descCol != null ? toText(row[map.descCol]) : null,
          contract_no: map.contractCol != null ? toText(row[map.contractCol]) : null,
          contract_date: map.contractDateCol != null ? toDate(row[map.contractDateCol]) : null,
          batches: [],
        };
        items.push(current);
        if (hasBatch) current.batches.push({ rowIndex: r + 1, batch: batchNo, request_no: requestNo, payment });
      } else if (current && hasBatch) {
        current.batches.push({ rowIndex: r + 1, batch: batchNo, request_no: requestNo, payment });
      }
    }
    if (items.length > 0) sheets.push({ sheet: sheetName, rows: items });
  }
  return { zone: { code, name }, sheets, totalRows: sheets.reduce((s, x) => s + x.rows.length, 0), skippedEmpty };
}

export async function commit(parsed, projectId, zoneCode, uploadId = null) {
  const db = getDb();
  const report = { doc_type: 'supplier_payment', ok: 0, errors: 0, items: [], skipped_empty: parsed.skippedEmpty || 0 };
  const prNote = uploadId ? `imported: supplier-AP | upload #${uploadId}` : 'imported: supplier-AP';
  for (const sheet of parsed.sheets) {
    for (const [idx, row] of sheet.rows.entries()) {
      // parents without any payment batch carry no AP content — skip silently
      if (!row.batches.length) continue;
      for (const [bIdx, b] of row.batches.entries()) {
        try {
          const contractNo = row.contract_no || `AP-${row.ref_code}`;
          let contract = await db.prepare('SELECT id, total_value, legal_regime FROM contracts WHERE project_id = ? AND contract_no = ?').getAsync(projectId, contractNo);
          if (!contract) {
            const regime = row.contract_date && String(row.contract_date).slice(0, 10) < '2026-07-01' ? 'pre_2026_07' : 'post_2026_07';
            // b.payment.value là số tiền của ĐỢT thanh toán này (nó cũng là
            // invoice/PR amount bên dưới), không phải tổng giá trị hợp đồng —
            // ghi nó vào total_value làm mọi đợt sau bị trần đợt đầu chặn
            // (vòng 5 N19). Sổ không có cột tổng hợp đồng đáng tin nên để NULL:
            // các chốt trần ở dưới đều đã bỏ qua khi total_value NULL.
            const ins = await db.prepare(
              `INSERT INTO contracts (project_id, contract_no, contract_name, signed_date, total_value, legal_regime) VALUES (?, ?, ?, ?, ?, ?)`
            ).runAsync(projectId, contractNo, row.description, row.contract_date, null,
              // Chế độ luật suy từ ngày ký hợp đồng trong sổ (9999cc).
              regime);
            contract = { id: Number(ins.lastInsertRowid), total_value: null, legal_regime: regime };
          }
          if (!contract) throw new Error(`Cannot resolve contract ${contractNo}`);
          const invoiceNo = b.request_no || `AP-REQ-${row.ref_code}-L${b.batch || bIdx + 1}`;
          let invoice = await db.prepare('SELECT id, amount FROM invoices WHERE contract_id = ? AND invoice_no = ?').getAsync(contract.id, invoiceNo);
          if (!invoice) {
            // Trần hợp đồng như route tạo hóa đơn (audit M4): importer không
            // được là đường ghi tiền duy nhất bỏ qua mọi trần. Vượt -> lỗi
            // dòng cần đối soát, không ghi.
            if (contract.total_value != null && b.payment?.value != null) {
              const invoiced = await db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM invoices WHERE contract_id = ?').getAsync(contract.id);
              if (Number(invoiced?.s || 0) + Number(b.payment.value) > Number(contract.total_value)) {
                throw new Error(`invoice amount exceeds contract total for ${contractNo}; manual reconciliation required`);
              }
            }
            // Sổ S&P KHÔNG có cột "ngày hoá đơn" riêng. Bản cũ đọc
            // `b.payment?.actual || b.payment?.eta` — hai trường `parsePay` chưa bao
            // giờ tạo ra ⇒ `invoice_date` luôn NULL. Dùng ngày hồ sơ thanh toán
            // (`dossier_date`), cùng mốc ngày mà dòng dưới ghi vào
            // `payment_requests.request_date`. Đọc qua `toDate` của `lib/dates.js`
            // (hiểu `Date` từ xlsx, `dd/mm/yyyy` và cả ISO `YYYY-MM-DD`) — không tự
            // cắt chuỗi ngày.
            const invoiceDate = b.payment?.dossier_date ?? null;
            const ins = await db.prepare(
              `INSERT INTO invoices (contract_id, invoice_no, invoice_date, amount, status) VALUES (?, ?, ?, ?, 'SUBMITTED')`
            ).runAsync(contract.id, invoiceNo, invoiceDate, b.payment?.value ?? null);
            invoice = { id: Number(ins.lastInsertRowid) };
          }
          const prNo = b.request_no || invoiceNo;
          let pr = await db.prepare('SELECT id, status FROM payment_requests WHERE invoice_id = ? AND request_no = ?').getAsync(invoice.id, prNo);
          if (!pr) {
            // Trần tạm ứng cho importer (verify MEDIUM): đợt ADVANCE nhập từ
            // sổ không được vượt 30%/50% giá trị hợp đồng theo legal_regime.
            const advanceValue = Number(b.payment?.advance || 0);
            if (advanceValue > 0 && contract.total_value != null && Number(contract.total_value) > 0 && b.payment?.value != null) {
              const capPct = contract.legal_regime === 'pre_2026_07' ? 50 : 30;
              const advActive = await db.prepare(
                `SELECT COALESCE(SUM(pr.amount + COALESCE(pr.retention_amount,0)),0) AS s
                 FROM payment_requests pr JOIN invoices i ON i.id = pr.invoice_id
                 WHERE i.contract_id = ? AND pr.kind = 'ADVANCE' AND pr.status IN ('PENDING','SUBMITTED','APPROVED','PAID')`,
              ).getAsync(contract.id);
              if ((Number(advActive?.s || 0) + Number(b.payment.value)) * 100 > capPct * Number(contract.total_value)) {
                throw new Error(`advance exceeds contract advance cap for ${contractNo}; manual reconciliation required`);
              }
            }
            if (invoice.amount != null && b.payment?.value != null) {
              const active = await db.prepare(
                `SELECT COALESCE(SUM(amount + COALESCE(retention_amount,0)),0) AS s FROM payment_requests
                 WHERE invoice_id = ? AND status IN ('PENDING','SUBMITTED','APPROVED','PAID')`,
              ).getAsync(invoice.id);
              if (Number(active?.s || 0) + Number(b.payment.value) > Number(invoice.amount)) {
                throw new Error(`payment request exceeds invoice amount for ${prNo}; manual reconciliation required`);
              }
            }
            // kind theo cột tạm ứng của sổ (9999cl): chỉ ghi phân loại, không
            // áp trần tạm ứng ở importer trong đợt này (SP-1a đã xếp dòng có
            // paid_date vào lỗi đối soát; dòng tạm ứng chưa trả vẫn commit).
            const kind = Number(b.payment?.advance) > 0 ? 'ADVANCE' : 'PROGRESS';
            const ins = await db.prepare(
              `INSERT INTO payment_requests (invoice_id, request_no, request_date, amount, retention_amount, due_date, kind, status, notes) VALUES (?, ?, ?, ?, 0, ?, ?, 'PENDING', ?)`,
            ).runAsync(invoice.id, prNo, b.payment?.dossier_date || null, b.payment?.value ?? null, b.payment?.due_date || null, kind, prNote);
            pr = { id: Number(ins.lastInsertRowid), status: 'PENDING' };
          }
          if (b.payment?.paid_date) {
            // SP-1 (chủ dự án chốt 2026-12-10, phương án (a)): importer KHÔNG tự
            // ghi khoản đã chi. Cột "Giá trị còn lại" (balance) của sổ S&P chưa
            // rõ là dư nợ của cả hợp đồng hay riêng đợt này, nên paidAmount =
            // value - balance không có một nghĩa duy nhất; ghi nó (hay ghi PR
            // amount như trước, khi PR amount lại seed từ "giá trị hợp đồng")
            // đều có thể báo "đã chi" sai hệ thống. Hợp đồng/invoice/PR ở trên
            // vẫn được dựng ở PENDING để đối soát tay qua màn hình thanh toán;
            // dòng có paid_date tính là lỗi cần đối soát, không tính là ok.
            // Đo 2026-09-30: nhánh PAID cũ chưa từng chạy được trên sổ thật (cả
            // 14 file Vật tư *.xlsx đều có ô thanh toán rỗng) — dừng tự ghi PAID
            // không làm mất hành vi đã chạy đúng nào.
            throw new Error(
              'paid_date present but value/balance semantics unconfirmed (SP-1a); manual reconciliation required — importer does not write payments',
            );
          }
          report.ok++;
        } catch (e) {
          recordFailure(report, { sheet: sheet.sheet, row: b.rowIndex ?? idx + 1, ref: row.ref_code, message: e.message, keep: { code: row.ref_code, batch: b.batch } });
        }
      }
    }
  }
  return report;
}
