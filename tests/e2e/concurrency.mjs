import '../tools/require-test-target.mjs';
// Kiểm thử SONG SONG cho ba chỗ từng ghi đọc-rồi-ghi không khoá.
//
// Vì sao cần: mọi bài kiểm e2e hiện có chạy **tuần tự**, nên không bài nào
// thấy được lớp lỗi này. Hai bài trước đã từng xanh trong khi lỗi còn nguyên vì
// vậy — `cron-tenant-scope.mjs` phải sửa mới chạm được đúng đường cron.
//
// Ba tình huống dưới, tất cả đều **không cần may mắn về thời điểm**:
//
//   1. `revision_number` — tạo 6 bản sửa của cùng một bản gốc, gọi song song.
//      `routes/material-submittals.js` đọc `revision_number` của bản gốc **ngoài**
//      transaction rồi `+1`; không có unique index nào chặn. Hai request đồng thời
//      cùng đọc `0` ⇒ hai bản sửa "số 1".
//   2. apply hai lần cùng một scenario, song song — khoá `FOR UPDATE` trong
//      transaction phải khiến đúng một lần thắng, lần kia 409.
//   3. apply A, apply B, rồi rollback A — thứ tự này **tuần tự** cũng đã đủ để mất
//      dữ liệu nếu rollback khôi phục ảnh chụp cũ đè lên thay đổi của B. Đây là
//      biến thể tuần tự của cùng một lỗi, nên kiểm nó không cần chạy song song.
//
//   node tests/e2e/concurrency.mjs
import { api, loginAs, auth, ok, summary, psql } from './lib.mjs';
import { getDb, closeDb } from '../../backend/src/db/index.js';
import { cleanupProjectsOnExit, cleanupRowsOnExit } from './lib-cleanup.mjs';

// `admin` thay vì `ceo`: CEO bị 403 ở `POST /api/material-submittals`, còn
// apply/rollback scenario thì `CAN_APPROVE = [requireRole('admin','ceo'), …]` nên
// admin cũng đủ. Một tài khoản cho cả bài để không lẫn quyền.
const token = await loginAs('admin@hbg.com');
const H = auth(token);
const db = getDb();
const PROJECT = 1;


// Dọn dự án thử nghiệm nếu bài dừng giữa chừng — xem `lib-cleanup.mjs`.
cleanupProjectsOnExit(['TST-CONC-%'], { label: 'concurrency' });
// Submittal thử **không** nằm trong dự án thử (mã `TST-CONC-…`, `project_id = 1` là
// dự án demo) nên `cleanupProjectsOnExit` không xoá được. Trước đây bài dọn chúng ở
// **cuối file**, nên mọi lần chết sớm để lại rác — và khẳng định "đã dọn submittal thử"
// đếm **toàn cục** (`LIKE 'TST-CONC-%'`) nên rác của lần chết sớm làm đỏ lần chạy sau.
//
// Đo 2026-09-28: chính lệnh chẩn đoán `node … | head -14` của tôi đóng pipe ⇒ node chết
// SIGPIPE trước đoạn dọn ⇒ 3 dòng rác ⇒ lần chạy kế sau đỏ ở đúng khẳng định đó.
// Đăng ký ở `exit` là cách duy nhất chịu được cả SIGPIPE, cả `process.exit(1)`.
// B16: bảng legacy `material_submittals` đã nghỉ hưu cùng route của nó; bài port
// sang `submittals` v2. Dòng audit của bản sửa mang `resource_id` = id submittal
// cha (`routes/submittals.js:270`), nên lọc theo subquery là đủ và không bỏ sót.
cleanupRowsOnExit(
  [
    ['audit_log', "resource_type IN ('submittal','submittal_revision','submittal_review') AND resource_id IN (SELECT id FROM submittals WHERE code LIKE 'TST-CONC-%')"],
    ['submittals', "code LIKE 'TST-CONC-%'"],
  ],
  { label: 'concurrency-submittals' },
);
const stamp = Date.now().toString().slice(-7);
const madeSubmittals = [];
const madeScenarios = [];

// ---------------------------------------------------------------------------
// 1. revision_no khi tạo bản sửa song song
// ---------------------------------------------------------------------------
// B16: port từ `material_submittals` (route nghỉ hưu) sang submittals v2.
// Mô hình v2 là **một chuỗi tuyến tính trên cùng một submittal**:
// `(submittal_id, revision_no)` unique (`backend/drizzle/9999bj_submittals_v2.sql:55`),
// và `POST /api/submittals/:id/revisions` khoá `FOR UPDATE` dòng submittal trước khi
// cấp số kế tiếp (`backend/src/routes/submittals.js:274-282`). Vì vậy các request
// đồng thời phải nối tiếp nhau: mỗi request nhận một số riêng, không request nào
// ghi đè số của request khác. Bất biến cũ "không có hai dòng cùng (bản gốc, số thứ
// tự)" giữ nguyên dưới dạng `(submittal_id, revision_no)`.
//
// Khẳng định cũ "đúng một bản sửa được tạo, 5 request còn lại 409" thuộc mô hình
// cũ (mỗi bản gốc là một dòng và chỉ có một bản sửa con). v2 cố ý cho phép nhiều
// bản sửa nối tiếp (`REVISABLE_FROM` gồm cả SUBMITTED,
// `backend/src/lib/submittals.js:14`) và `submittals.mjs:84-91` là bài v2 phủ
// chuỗi bản sửa. Ở đây giữ điều quan trọng hơn: số không trùng và chuỗi đi tiếp.
const made = await api(`/api/projects/${PROJECT}/submittals`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({ code: `TST-CONC-P${stamp}`, type: 'MATERIAL' }),
});
const parent = made.status === 201 ? Number(made.data?.id) : null;

if (!parent) {
  ok(false, `tạo được bản gốc để thử bản sửa (HTTP ${made.status}${made.data?.error ? `: ${made.data.error}` : ''})`);
} else {
  madeSubmittals.push(parent);
  ok(true, `tạo bản gốc #${parent} (revision 0)`);

  // 6 request cùng lúc, cùng một submittal cha.
  const N = 6;
  const results = await Promise.all(Array.from({ length: N }, () => api(`/api/submittals/${parent}/revisions`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ note: `TST-CONC-${stamp}` }),
  })));

  const created = results.filter((r) => r.status === 201);
  const errors = results.filter((r) => r.status !== 201);
  const revNos = created.map((r) => Number(r.data?.revision_no)).sort((a, b) => a - b);

  ok(created.length === N,
    `${N} request song song đều tạo được bản sửa (thấy ${created.length}; lỗi: ${JSON.stringify(errors.map((r) => [r.status, r.data?.code || r.data?.error]))})`);
  // Khoá `FOR UPDATE` biến tranh chấp thành hàng đợi: các số phải là 1..N, không trùng.
  ok(new Set(revNos).size === N && revNos.every((v, i) => v === i + 1),
    `số bản sửa là dãy 1..${N} không trùng (thấy [${revNos.join(',')}])`);

  // Bất biến quan trọng nhất: trong DB không được có hai dòng cùng
  // `(submittal_id, revision_no)`. Đây là điều unique index của v2 bảo vệ.
  const dupes = psql(`
    SELECT count(*) FROM (
      SELECT submittal_id, revision_no
      FROM submittal_revisions WHERE submittal_id = ${parent}
      GROUP BY 1, 2 HAVING count(*) > 1
    ) x`);
  ok(dupes === '0', `không có nhóm (submittal, số thứ tự) nào trùng (thấy ${dupes})`);

  const current = psql(`SELECT current_revision_no || '/' || status FROM submittals WHERE id = ${parent}`);
  ok(current === `${N}/SUBMITTED`,
    `submittal giữ số bản sửa mới nhất ${N} và ở SUBMITTED (thấy ${current})`);

  // Và chuỗi vẫn đi tiếp được: bản sửa của bản sửa phải nhận số +1.
  const next = await api(`/api/submittals/${parent}/revisions`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ note: `TST-CONC-N-${stamp}` }),
  });
  ok(next.status === 201 && Number(next.data?.revision_no) === N + 1,
    `bản sửa tiếp theo nhận số ${N + 1} (HTTP ${next.status}, rev=${next.data?.revision_no})`);
}

// ---------------------------------------------------------------------------
// 2. apply cùng một scenario hai lần song song
// ---------------------------------------------------------------------------
// Cần một lịch mà nén **khả thi**. Không dùng lịch dự án demo: `runCompression` neo
// vào `todayStr()` (xem `lib/cpm.js`), mà lịch demo nằm ở 2019-2020, tức quá khứ
// so với "hôm nay" ⇒ `targetDays` âm ⇒ mọi case đều 422 với thông điệp gây hiểu
// nhầm. Dựng dự án thử riêng có lịch quanh hiện tại, dọn trong `finally`.
//
// Mắt xích: 5 hạng mục × 20 ngày, tuần tự, bắt đầu 10 ngày trước hôm nay ⇒ lịch
// dài ~100 ngày. Đích = hôm nay + 60 ngày ⇒ nén được (mỗi hạng 20 → 12, trần
// `min_pct` mặc định 0.5).
const TODAY = psql('SELECT CURRENT_DATE') || '';
const d = (days) => psql(`SELECT (CURRENT_DATE + (${days})::int)::date::text`);
const startDay = await d(-10);
let targetDay = await d(60);

const projId = psql(`
  INSERT INTO projects (tenant_id, code, name_vi, name_en, status, created_at)
  SELECT tenant_id, 'TST-CONC-' || '${stamp}', 'Dự án thử song song', 'Concurrency fixture', 'ACTIVE', now()
  FROM projects WHERE id = ${PROJECT} RETURNING id`);

let zoneId = null;
let scenarioA = null;

if (!projId || !startDay || !targetDay) {
  ok(false, `dựng được dự án thử (#${projId || 'không'}), ngày ${startDay} → ${targetDay}`);
} else {
  zoneId = psql(`
    INSERT INTO zones (project_id, code, name_vi, name_en)
    VALUES (${projId}, 'TST', 'Khu thử', 'Test zone') RETURNING id`);

  // 5 hạng mục nối tiếp, mỗi hạng 20 ngày, có quan hệ tiền tố/hậu tố.
  const itemIds = [];
  for (let i = 1; i <= 5; i += 1) {
    const s0 = psql(`SELECT (DATE '${startDay}' + (${(i - 1) * 20})::int)::date::text`);
    const e0 = psql(`SELECT (DATE '${s0}' + 20)::date::text`);
    const id = psql(`
      INSERT INTO construction_schedule_items
        (project_id, zone_id, name_vi, name_en, plan_start_date, plan_end_date,
         plan_duration_days, progress_pct, status, created_at)
      VALUES (${projId}, ${zoneId}, 'Hạng mục thử ${i}', 'Fixture item ${i}',
              '${s0}', '${e0}', 20, 0, 'NOT_STARTED', now()) RETURNING id`);
    itemIds.push(id);
    if (i > 1) {
      await db.prepare(`INSERT INTO schedule_links (project_id, predecessor_id, successor_id, link_type, lag_days)
                  VALUES (${projId}, ?, ?, 'FS', 0)`).runAsync(itemIds[i - 2], id);
    }
  }
  ok(itemIds.length === 5, `dựng 5 hạng mục nối tiếp cho dự án thử #${projId}`);

  let pv = await api(`/api/projects/${projId}/schedule-compress/preview`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ target_end_date: targetDay, name: `TST-CONC-A-${stamp}` }),
  });
  if (pv.status === 201 && !pv.data.feasible && pv.data.earliest_feasible_target) {
    madeScenarios.push(Number(pv.data.scenario_id));
    targetDay = pv.data.earliest_feasible_target;
    pv = await api(`/api/projects/${projId}/schedule-compress/preview`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ target_end_date: targetDay, name: `TST-CONC-A-feasible-${stamp}` }),
    });
  }
  ok(pv.status === 201, `tạo scenario thử qua preview (HTTP ${pv.status}${pv.data?.error ? `: ${pv.data.error}` : ''})`);
  ok(pv.data?.feasible === true,
    `kịch bản nén khả thi trên dự án thử (feasible=${pv.data?.feasible}, tiết kiệm ${pv.data?.days_saved} ngày)`);
  if (pv.status === 201) {
    scenarioA = Number(pv.data.scenario_id);
    madeScenarios.push(scenarioA);
  }
}

if (scenarioA) {
  // Hai apply cùng lúc cho CÙNG một scenario: khoá `FOR UPDATE` phải khiến đúng
  // một lần thắng. Nếu cả hai cùng 200 thì trạng thái bị ghi đè hai lần.
  const [r1, r2] = await Promise.all([
    api(`/api/schedule-scenarios/${scenarioA}/apply`, { method: 'POST', headers: H, body: JSON.stringify({reason:'Synthetic concurrency self-approval review'}) }),
    api(`/api/schedule-scenarios/${scenarioA}/apply`, { method: 'POST', headers: H, body: JSON.stringify({reason:'Synthetic concurrency self-approval review'}) }),
  ]);
  const codes = [r1.status, r2.status].sort();
  ok(codes[0] === 200 && codes[1] === 409,
    `apply song song cùng một scenario: đúng một 200, một 409 (thấy ${JSON.stringify(codes)})`);

  // Chỉ một lần ghi trạng thái — kiểm bằng dấu vết audit, không tin HTTP status.
  //
  // Thông điệp lỗi mang kèm `scenarioA` và các dòng audit tìm thấy: đo 2026-09-28
  // bài đỏ 2 lần với số đếm 5 rồi 3 trong khi chạy cả bộ, nhưng chạy riêng thì luôn 1 —
  // không thể tái hiện. Không có id trong thông điệp thì lần đỏ sau lại phải đoán.
  const applies = psql(`SELECT count(*) FROM audit_log
    WHERE resource_type = 'schedule_scenario' AND resource_id = ${scenarioA} AND action = 'APPLY'`);
  const found = psql(`SELECT id || '/' || action || '/' || COALESCE(resource_id::text, 'NULL')
    FROM audit_log WHERE resource_type = 'schedule_scenario' ORDER BY id DESC LIMIT 8`)
    .split('\n').filter(Boolean);
  ok(Number(applies) === 1,
    `chỉ có 1 lần APPLY trong audit (thấy ${applies}; scenario=${scenarioA}; 8 dòng gần nhất: ${found.join(' ')})`);

  // Rollback ngay sau apply phải đi được — đây là đường hạnh phúc, và nó còn
  // đưa lịch về trạng thái gốc để phần 3 bắt đầu từ lịch chưa bị nén. Nếu bỏ,
  // phần 3 chạy trên lịch đã bị nén chặt nên cả hai kịch bản đều `days_saved = 0`
  // và không kiểm được gì (đã vấp đúng chỗ này).
  const rb = await api(`/api/schedule-scenarios/${scenarioA}/rollback`, { method: 'POST', headers: H, body: JSON.stringify({reason:'Synthetic concurrency self-approval review'}) });
  ok(rb.status === 200, `rollback ngay sau apply → HTTP ${rb.status}${rb.data?.error ? `: ${rb.data.error}` : ''}`);
}

// ---------------------------------------------------------------------------
// 3. apply kịch bản cũ rồi rollback nó khi đã có kịch bản mới hơn
// ---------------------------------------------------------------------------
// Điều kiện để lỗi xảy ra: kịch bản **lỏng** phải được apply **trước**, kịch bản
// **chặt** apply **sau**. Nếu làm ngược thì kịch bản chặt đã nén tới mức kịch bản
// lỏng không còn gì để nén (`days_saved = 0`, vân tay trùng nhau) và rollback là
// hợp lệ. Đo được đúng như vậy ở lần thử đầu — bài kiểm tưởng hỏng nhưng hoá ra
// kịch bản viết sai.
let scenarioLoose = null;   // đích xa hơn → nén ít
let scenarioTight = null;   // đích gần hơn → nén nhiều
if (projId && scenarioA) {
  let pv2 = await api(`/api/projects/${projId}/schedule-compress/preview`, {
    method: 'POST', headers: H,
    body: JSON.stringify({
      // Đích phải **xa** đủ để bản nén nhẹ còn khả thi: với sàn 0.9 thì lịch chỉ
      // rút được ~10%, nên ép nó về +60 ngày sẽ 422 (đo được: calendar end
      // 2026-12-27 > target). +90 ngày là ngày kết thúc tự nhiên của lịch thử.
      target_end_date: await d(90), name: `TST-CONC-loose-${stamp}`,
      // `min_pct` = sàn thời lượng: 0.9 ⇒ chỉ bóp tối đa 10%. Kịch bản chặt dùng
      // mặc định 0.5. Nếu cả hai cùng chạm sàn thì ra cùng kết quả.
      policy: { min_pct: 0.9, min_days_floor: 1 },
    }),
  });
  if (pv2.status === 201 && !pv2.data.feasible && pv2.data.earliest_feasible_target) {
    madeScenarios.push(Number(pv2.data.scenario_id));
    pv2 = await api(`/api/projects/${projId}/schedule-compress/preview`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ target_end_date: pv2.data.earliest_feasible_target,
        name: `TST-CONC-loose-feasible-${stamp}`, policy: { min_pct: 0.9, min_days_floor: 1 } }),
    });
  }
  if (pv2.status === 201) {
    scenarioLoose = Number(pv2.data.scenario_id);
    madeScenarios.push(scenarioLoose);
  }
  ok(Boolean(scenarioLoose),
    `tạo được kịch bản lỏng (đích +70 ngày) (HTTP ${pv2.status}${pv2.data?.error ? `: ${pv2.data.error}` : ''})`);

  // Cần một kịch bản **chưa apply** ở trạng thái DRAFT. Không dùng lại
  // `scenarioA` vì phần 2 đã apply nó, nên apply lại trả 409.
  const pv3 = await api(`/api/projects/${projId}/schedule-compress/preview`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ target_end_date: targetDay, name: `TST-CONC-tight-${stamp}` }),
  });
  if (pv3.status === 201) {
    scenarioTight = Number(pv3.data.scenario_id);
    madeScenarios.push(scenarioTight);
  }
  ok(Boolean(scenarioTight) && scenarioTight !== scenarioA,
    `tạo được kịch bản chặt mới ở DRAFT (HTTP ${pv3.status}${pv3.data?.error ? `: ${pv3.data.error}` : ''})`);
}

if (scenarioLoose && scenarioTight) {
  const lịch = () => psql(`SELECT coalesce(string_agg(coalesce(plan_start_date::text,'') || '|' || coalesce(plan_end_date::text,'') || '|' || coalesce(plan_duration_days::text,''), ',' ORDER BY id), '')
                              FROM construction_schedule_items WHERE project_id = ${projId}`);

  // 1) Apply kịch bản LỎNG trước — lịch ở trạng thái nén ít.
  const aLoose = await api(`/api/schedule-scenarios/${scenarioLoose}/apply`, { method: 'POST', headers: H, body: JSON.stringify({reason:'Synthetic concurrency self-approval review'}) });
  ok(aLoose.status === 200, `apply kịch bản lỏng → HTTP ${aLoose.status}${aLoose.data?.error ? `: ${aLoose.data.error}` : ''}`);
  const lịchSauLoose = lịch();

  // The first approval invalidates earlier fingerprints. Re-preview against
  // the approved schedule before the second independent approval.
  const refreshed = await api(`/api/projects/${projId}/schedule-compress/preview`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ target_end_date: targetDay, name: `TST-CONC-tight-refreshed-${stamp}` }),
  });
  ok(refreshed.status === 201, `refresh stale draft after first approval (HTTP ${refreshed.status})`);
  if (refreshed.status === 201) { scenarioTight = Number(refreshed.data.scenario_id); madeScenarios.push(scenarioTight); }

  // 2) Apply kịch bản CHẶT — lịch bị kéo về ngắn hơn.
  const aTight = await api(`/api/schedule-scenarios/${scenarioTight}/apply`, { method: 'POST', headers: H, body: JSON.stringify({reason:'Synthetic concurrency self-approval review'}) });
  ok(aTight.status === 200, `apply kịch bản chặt → HTTP ${aTight.status}${aTight.data?.error ? `: ${aTight.data.error}` : ''}`);
  const lịchSauTight = lịch();
  ok(lịchSauLoose !== lịchSauTight,
    'hai kịch bản cho ra hai trạng thái lịch khác nhau'
    + (lịchSauLoose === lịchSauTight ? ' — nếu trùng thì phần dưới không kiểm được gì' : ''));

  // 3) Rollback kịch bản CŨ (lỏng). Ảnh chụp `applied_before` của nó là trạng thái
  //    trước khi nén, nên ghi đè lúc này sẽ **xoá mất** thay đổi của kịch bản chặt
  //    vừa apply. Phải bị từ chối, hoặc thành công mà lịch phải không đổi.
  const rb = await api(`/api/schedule-scenarios/${scenarioLoose}/rollback`, { method: 'POST', headers: H, body: JSON.stringify({reason:'Synthetic concurrency self-approval review'}) });
  const lịchSauRb = lịch();

  if (rb.status === 200) {
    ok(lịchSauTight === lịchSauRb,
      'rollback kịch bản cũ thành công mà KHÔNG xoá thay đổi của kịch bản mới');
  } else {
    ok(rb.status === 409, `rollback kịch bản cũ bị từ chối (HTTP ${rb.status}: ${rb.data?.error || 'không có thông điệp'})`);
    ok(/changed|newer|overwrite/i.test(String(rb.data?.error || '')),
      `thông điệp 409 giải thích lý do là lịch đã đổi (thấy: "${rb.data?.error}")`);
    ok(lịchSauTight === lịchSauRb, 'bị từ chối mà lịch giữ nguyên — không đụng vào dữ liệu');
  }

  // 4) Đường hạnh phúc: rollback kịch bản MỚI NHẤT thì phải đi được.
  const rbTight = await api(`/api/schedule-scenarios/${scenarioTight}/rollback`, { method: 'POST', headers: H, body: JSON.stringify({reason:'Synthetic concurrency self-approval review'}) });
  ok(rbTight.status === 200,
    `rollback kịch bản mới nhất thì thành công (HTTP ${rbTight.status}${rbTight.data?.error ? `: ${rbTight.data.error}` : ''})`);
  ok(lịch() === lịchSauLoose,
    'sau khi rollback kịch bản mới nhất, lịch về đúng trạng thái của kịch bản lỏng');
}

// ---------------------------------------------------------------------------
// 4. Ghi chu trình vào lịch bằng hai request ngược chiều chạy song song
// ---------------------------------------------------------------------------
// Hai request `A→B` và `B→A` cùng lúc. Trước khi sửa, `validateNewLink` chạy trên
// ảnh chụp lấy **trước** `BEGIN` nên cả hai đều thấy đồ thị không chu trình, cùng qua
// kiểm tra, cùng commit — và chu trình được ghi vào. Hậu quả vĩnh viễn:
// `lib/cpm.js:topoSort` ném `cyclic schedule graph` cho mọi lần tính CPM, nên
// `schedule-compress/preview` và `apply` của dự án đó trả 500 tới khi ai đó xoá
// thủ công quan hệ. Nay kiểm tra nằm trong transaction sau `lockProject`.
if (projId) {
  // Fixture đã có sẵn chuỗi 1→2→3→4→5, nên phải chọn **hai đầu dãy**: cặp đó chưa có
  // quan hệ trực tiếp, `a→b` không tạo chu trình, và `b→a` thì đóng vòng. Chọn hai
  // hạng liền nhau sẽ đụng cạnh có sẵn và cả hai request đều bị 422 vì lý do khác —
  // bài kiểm xanh vì lý do sai.
  const row = psql(`SELECT (array_agg(id ORDER BY id))[1] AS a,
                           (array_agg(id ORDER BY id DESC))[1] AS b
                    FROM construction_schedule_items WHERE project_id = ${projId}`);
  const a = Number((row || '').split('|')[0]);
  const b = Number((row || '').split('|')[1]);
  ok(Boolean(a && b && a !== b), `có 2 hạng mục ở hai đầu dãy để thử chu trình (${a} ↔ ${b})`);

  if (a && b) {
    // **Vòng** N cạnh, tất cả bắn cùng lúc, thay vì đúng 2 cạnh ngược chiều.
    //
    // Lý do: với 2 request, cửa sổ tranh chấp quá hẹp để chắc chắn — đo được bài kiểm
    // 2-request **PASS 5/5 lần cả khi đã gỡ khoá**, tức nó không bắt được lỗi. Bài
    // kiểm không bắt được lỗi thì tệ hơn không có bài kiểm, vì nó tạo cảm giác an toàn.
    // Vòng 6 cạnh mở rộng cửa sổ đủ rộng: không khoá thì gần như chắc chắn có một
    // vòng được ghi vào; có khoá thì request sau chờ và thấy vòng nên bị 422.
    // Phải có **cả hai chiều**; nếu tất cả cùng một cạnh `a→b` thì index unique
    // `schedule_links_pred_succ_uq` chặn hết và vòng không bao giờ hình thành.
    //
    // ⚠️ **Bài này KHÔNG chứng minh được lỗi đã sửa.** Đo thật: bỏ `lockProject` và
    // đưa `validateNewLink` ra ngoài transaction, chạy lại 5 lần — **5/5 lần PASS**.
    // Cửa sổ tranh chấp quá hẹp để tái hiện trong môi trường này (đường request ngắn,
    // Node chạy JS một luồng, index unique chặn phần trùng). Giữ bài kiểm vì nó vẫn
    // bảo vệ **hợp đồng** quan trọng: không vòng nào được ghi và CPM không được gãy
    // sau đó. Nhưng đừng đọc là "đã chứng minh khoá hoạt động" — bằng chứng cho điều đó
    // là mã, không phải bài kiểm này. Xem mục 11.22 trong `docs/CODEBASE_BUG_AUDIT.md`.
    const HALF = 4;
    const ring = await Promise.all(Array.from({ length: HALF * 2 }, (_, k) => {
      const fwd = k % 2 === 0;
      return api(`/api/projects/${projId}/schedule-links`, {
        method: 'POST', headers: H,
        body: JSON.stringify({
          predecessor_id: fwd ? a : b, successor_id: fwd ? b : a, link_type: 'FS', lag_days: 0,
        }),
      });
    }));
    const created = ring.filter((r) => r.status === 201).length;
    const codes = {};
    for (const r of ring) codes[r.status] = (codes[r.status] || 0) + 1;
    ok(created === 1,
      `${HALF * 2} request (${HALF} mỗi chiều) chỉ tạo được đúng 1 cạnh — không có vòng (thấy ${created}; mã: ${JSON.stringify(codes)})`);
    ok(!ring.some((r) => r.status >= 500),
      `không request nào 5xx (mã: ${JSON.stringify(codes)})`);

    // Bằng chứng quyết định: đồ thị sau đó **không** có chu trình, nên CPM vẫn chạy.
    const cpm = await api(`/api/projects/${projId}/schedule-compress/preview`, {
      method: 'POST', headers: H, body: JSON.stringify({ target_end_date: await d(60), name: `TST-CONC-cyc-${stamp}` }),
    });
    ok(cpm.status === 201 || cpm.status === 422,
      `CPM vẫn tính được sau khi thử chu trình (HTTP ${cpm.status}) — không bị "cyclic schedule graph"`);
    ok(!/cyclic/i.test(String(cpm.data?.error || '')),
      `không có lỗi cyclic (thấy "${cpm.data?.error || 'không lỗi'}")`);
    if (cpm.status === 201) madeScenarios.push(Number(cpm.data.scenario_id));
  }
}

// ---------------------------------------------------------------------------
// 5. sync/resolve + MR submit: double-submit song song — đúng một bên thắng
// ---------------------------------------------------------------------------
// sync/resolve: nhánh CLIENT claim bằng `UPDATE ... WHERE status='PENDING'`
// trong transaction (routes/sync.js), nên request thứ hai hoặc 409 (claim hụt)
// hoặc 422 (đọc lại thì đã RESOLVED) — không bao giờ 200 lần hai, không 5xx.
// MR submit: `transitionRow` UPDATE có guard `status = <trạng thái đã đọc>`
// nên kết quả tương tự: một 200, còn lại 409 STALE_RECORD hoặc 422.
cleanupRowsOnExit(
  [
    ['audit_log', "resource_type = 'material_request' AND resource_id IN (SELECT id FROM material_requests WHERE code LIKE 'TST-CONC-MR-%')"],
    ['approval_steps', "instance_id IN (SELECT id FROM approval_instances WHERE resource_type = 'material_request' AND resource_id IN (SELECT id FROM material_requests WHERE code LIKE 'TST-CONC-MR-%'))"],
    ['approval_instances', "resource_type = 'material_request' AND resource_id IN (SELECT id FROM material_requests WHERE code LIKE 'TST-CONC-MR-%')"],
    ['material_request_lines', "material_request_id IN (SELECT id FROM material_requests WHERE code LIKE 'TST-CONC-MR-%')"],
    ['material_requests', "code LIKE 'TST-CONC-MR-%'"],
    ['offline_sync_queue', "client_id LIKE 'TST-CONC-%'"],
  ],
  { label: 'concurrency-mr-sync' },
);

{
  // Dựng hạng mục riêng trong dự án fixture của bài (không mượn dữ liệu dự án
  // demo — scratch DB không có sẵn hạng mục lịch nào ở project 1).
  const schedId = (projId && zoneId) ? psql(`
    INSERT INTO construction_schedule_items
      (project_id, zone_id, name_vi, plan_start_date, plan_end_date,
       plan_duration_days, progress_pct, status, created_at)
    VALUES (${projId}, ${zoneId}, 'Hạng mục thử sync ${stamp}', CURRENT_DATE, CURRENT_DATE + 10,
            10, 0, 'NOT_STARTED', now()) RETURNING id`) : '';
  if (!schedId) {
    ok(false, 'dựng được hạng mục lịch để thử sync/resolve');
  } else {
    const enq = await api('/api/sync/enqueue', {
      method: 'POST', headers: H,
      body: JSON.stringify({
        client_id: `TST-CONC-${stamp}-sync`, resource_type: 'construction_schedule_item',
        server_record_id: Number(schedId), resource_json: { progress_pct: 0.42 },
      }),
    });
    const qid = enq.status === 201 ? Number(enq.data?.id) : null;
    ok(!!qid, `enqueue được sync item thử (HTTP ${enq.status}${enq.data?.error ? `: ${enq.data.error}` : ''})`);
    if (qid) {
      const resolved = await Promise.all([
        api('/api/sync/resolve', { method: 'POST', headers: H, body: JSON.stringify({ queue_id: qid, winner: 'CLIENT' }) }),
        api('/api/sync/resolve', { method: 'POST', headers: H, body: JSON.stringify({ queue_id: qid, winner: 'CLIENT' }) }),
      ]);
      const codes = resolved.map((r) => r.status).sort((x, y) => x - y);
      ok(codes[0] === 200 && (codes[1] === 409 || codes[1] === 422) && !codes.some((c) => c >= 500),
        `sync/resolve double-submit: đúng một 200, còn lại 409/422 (thấy ${JSON.stringify(codes)})`);
      ok(psql(`SELECT status FROM offline_sync_queue WHERE id = ${qid}`) === 'RESOLVED',
        'queue item ở RESOLVED sau double-submit');
      const applies = psql(`SELECT count(*) FROM audit_log WHERE action = 'SYNC_APPLY' AND note LIKE '%queue #${qid}%'`);
      ok(applies === '1', `chỉ một lần SYNC_APPLY trong audit cho queue #${qid} (thấy ${applies})`);
      const pct = psql(`SELECT progress_pct FROM construction_schedule_items WHERE id = ${schedId}`);
      ok(pct === '0.42', `payload CLIENT áp đúng một lần (progress_pct=${pct})`);
      await db.prepare('DELETE FROM audit_log WHERE note LIKE ?').runAsync(`%queue #${qid}%`).catch(() => {});
      await db.prepare('DELETE FROM offline_sync_queue WHERE id = ?').runAsync(qid).catch(() => {});
      await db.prepare('DELETE FROM construction_schedule_items WHERE id = ?').runAsync(schedId).catch(() => {});
    }
  }

  const mrMade = await api(`/api/projects/${PROJECT}/procurement/material-requests`, {
    method: 'POST', headers: H,
    body: JSON.stringify({
      code: `TST-CONC-MR-${stamp}`,
      lines: [{ material_code: 'CONC-X', name_vi: 'Vật tư thử song song', qty: 1 }],
    }),
  });
  const mrId = mrMade.status === 201 ? Number(mrMade.data?.id) : null;
  ok(!!mrId, `tạo được MR thử để double-submit (HTTP ${mrMade.status}${mrMade.data?.error ? `: ${mrMade.data.error}` : ''})`);
  if (mrId) {
    const submits = await Promise.all([
      api(`/api/material-requests/${mrId}/submit`, { method: 'POST', headers: H }),
      api(`/api/material-requests/${mrId}/submit`, { method: 'POST', headers: H }),
    ]);
    const codes = submits.map((r) => r.status).sort((x, y) => x - y);
    ok(codes[0] === 200 && (codes[1] === 409 || codes[1] === 422) && !codes.some((c) => c >= 500),
      `MR submit double-submit: đúng một 200, còn lại 409/422 (thấy ${JSON.stringify(codes)}; lỗi: ${JSON.stringify(submits.map((r) => [r.status, r.data?.code || r.data?.error]))})`);
    ok(psql(`SELECT status FROM material_requests WHERE id = ${mrId}`) === 'SUBMITTED',
      'MR ở SUBMITTED sau double-submit');
    const instances = psql(`SELECT count(*) FROM approval_instances WHERE resource_type = 'material_request' AND resource_id = ${mrId}`);
    ok(Number(instances) === 1, `chỉ một approval instance sau double-submit (thấy ${instances})`);
    await db.prepare('DELETE FROM audit_log WHERE resource_type = ? AND resource_id = ?').runAsync('material_request', mrId).catch(() => {});
    await db.prepare('DELETE FROM approval_steps WHERE instance_id IN (SELECT id FROM approval_instances WHERE resource_type = ? AND resource_id = ?)').runAsync('material_request', mrId).catch(() => {});
    await db.prepare('DELETE FROM approval_instances WHERE resource_type = ? AND resource_id = ?').runAsync('material_request', mrId).catch(() => {});
    await db.prepare('DELETE FROM material_request_lines WHERE material_request_id = ?').runAsync(mrId).catch(() => {});
    await db.prepare('DELETE FROM material_requests WHERE id = ?').runAsync(mrId).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Dọn
// ---------------------------------------------------------------------------
for (const id of madeScenarios) {
  // Trả lịch về trạng thái trước khi thử: xoá bản ghi scenario và rollback mọi
  // thay đổi còn treo.
  await db.prepare(`UPDATE schedule_scenarios SET status = 'APPLIED',
    result = result || jsonb_build_object('applied_before', COALESCE(result->'applied_before', '[]'::jsonb))
    WHERE id = ?`).runAsync(id).catch(() => {});
  await db.prepare('DELETE FROM schedule_scenarios WHERE id = ?').runAsync(id);
  await db.prepare("DELETE FROM audit_log WHERE resource_type = 'schedule_scenario' AND resource_id = ?").runAsync(id);
}
if (projId) {
  // FK notifications.project_id → projects: phải xoá thông báo trước, nếu không
  // lần dọn này ném lỗi ràng buộc và mọi dòng sau bị bỏ (bài dọn 3 lần trước đã
  // để lại dữ liệu vì đúng lý do này).
  await db.prepare('DELETE FROM notifications WHERE project_id = ?').runAsync(projId);
  await db.prepare('DELETE FROM schedule_links WHERE project_id = ?').runAsync(projId);
  await db.prepare('DELETE FROM construction_schedule_items WHERE project_id = ?').runAsync(projId);
  await db.prepare('DELETE FROM zones WHERE project_id = ?').runAsync(projId);
  await db.prepare('DELETE FROM schedule_baseline_items WHERE baseline_id IN (SELECT id FROM schedule_baselines WHERE project_id = ?)').runAsync(projId);
  await db.prepare('DELETE FROM schedule_baselines WHERE project_id = ?').runAsync(projId);
  await db.prepare('DELETE FROM projects WHERE id = ?').runAsync(projId);
  await db.prepare("DELETE FROM audit_log WHERE resource_type = 'projects' AND resource_id = ?").runAsync(projId);
}
if (madeSubmittals.length) {
  const list = madeSubmittals.join(',');
  await db.prepare(`DELETE FROM submittals WHERE id IN (${list})`).runAsync();
  await db.prepare(`DELETE FROM audit_log WHERE resource_type IN ('submittal','submittal_revision','submittal_review') AND resource_id IN (${list})`).runAsync();
}
await closeDb();

const leftSub = psql("SELECT count(*) FROM submittals WHERE code LIKE 'TST-CONC-%'");
ok(leftSub === '0', `đã dọn submittal thử (còn ${leftSub})`);
const leftSc = psql("SELECT count(*) FROM schedule_scenarios WHERE name LIKE 'TST-CONC-%'");
ok(leftSc === '0', `đã dọn scenario thử (còn ${leftSc})`);
const leftProj = psql("SELECT count(*) FROM projects WHERE code LIKE 'TST-CONC-%'");
ok(leftProj === '0', `đã dọn dự án thử (còn ${leftProj})`);

summary();
