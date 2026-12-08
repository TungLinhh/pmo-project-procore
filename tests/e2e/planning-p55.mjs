import './../tools/require-test-target.mjs';
// BUG_REPORT_FULL_VI.md mục 5.5 (Tiến độ, kế hoạch, báo cáo ngày) — các lỗi còn lại.
// Mỗi khối ứng với một lỗi và phải có thể ĐỎ: khẳng định đo hành vi thật
// (HTTP status + mã lỗi nghiệp vụ, giá trị trong DB), không bám nhãn hiển thị.
//
//   node scripts/with-test-db.mjs --task T24 -- node tests/e2e/planning-p55.mjs
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';
import { findCycle } from '../../backend/src/lib/cpm.js';

const s = await scratch({ prefix: 'planning_p55', port: 3523 });
const base = 'http://127.0.0.1:3523';
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const localDate = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function api(as, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(as ? { Authorization: `Bearer ${as}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data, headers: res.headers };
}
async function login(email) {
  const r = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'admin123' }) });
  if (r.status !== 200) throw new Error(`login ${email}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}
// Chờ backend HTTP của server thật sự kẹt trên một khoá (đo bằng pg_stat_activity,
// không đoán bằng sleep).
async function waitForBlockedBackend(timeoutMs = 8000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = await s.db.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    if (r.rows[0].n > 0) return true;
    await sleep(50);
  }
  return false;
}

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const pmToken = await login('pm@hbg.com');
  const siteToken = await login('site@hbg.com');
  const users = (await s.db.query("SELECT id, email FROM users WHERE email IN ('pm@hbg.com','site@hbg.com')")).rows;
  const pm = users.find((u) => u.email === 'pm@hbg.com');
  const site = users.find((u) => u.email === 'site@hbg.com');

  const projectRes = await api(admin, '/api/projects', { method: 'POST', body: JSON.stringify({ code: `P55-${Date.now()}`, name_vi: 'Dự án P5.5' }) });
  if (projectRes.status !== 201) throw new Error(`create project: ${projectRes.status} ${JSON.stringify(projectRes.data)}`);
  const pid = projectRes.data.id;
  for (const user of [pm, site]) {
    const m = await api(admin, `/api/projects/${pid}/members`, { method: 'POST', body: JSON.stringify({ user_id: user.id }) });
    if (![200, 201].includes(m.status)) throw new Error(`add member ${user.email}: ${m.status}`);
  }

  const boq = async (body) => api(admin, `/api/projects/${pid}/construction/boq-items`, { method: 'POST', body: JSON.stringify(body) });
  const b1 = await boq({ code: 'P55-B1', description_vi: 'Bê tông', unit: 'm3', contract_qty: 100, unit_rate: 10 });
  const b2 = await boq({ code: 'P55-B2', description_vi: 'Thép', unit: 'kg', contract_qty: 200, unit_rate: 5 });
  if (b1.status !== 201 || b2.status !== 201) throw new Error(`create BOQ: ${b1.status}/${b2.status} ${JSON.stringify([b1.data, b2.data])}`);
  const act1 = await api(admin, `/api/projects/${pid}/construction/activities`, {
    method: 'POST', body: JSON.stringify({ code: 'P55-A1', name_vi: 'Đổ bê tông', boq_item_id: b1.data.id, duration_days: 10 }),
  });
  if (act1.status !== 201) throw new Error(`create activity: ${act1.status} ${JSON.stringify(act1.data)}`);

  const newReport = (date) => api(siteToken, `/api/projects/${pid}/daily-reports`, { method: 'POST', body: JSON.stringify({ report_date: date }) });

  // ── 2. PATCH work item boq_item_id:null ────────────────────────────────────
  const d1 = await newReport('2026-12-01');
  const w1 = await api(siteToken, `/api/daily-reports/${d1.data.id}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b1.data.id, qty: 10 }),
  });
  check('tạo dòng khối lượng có progress_entry', w1.status === 201 && Boolean(w1.data.progress_entry_id), `${w1.status} pe=${w1.data.progress_entry_id}`);
  const nullBoq = await api(siteToken, `/api/daily-reports/${d1.data.id}/work-items/${w1.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ boq_item_id: null }),
  });
  check('PATCH boq_item_id:null trên dòng có progress entry → 422 (không 500)', nullBoq.status === 422 && nullBoq.data.code === 'BOQ_REQUIRED',
    `${nullBoq.status} ${nullBoq.data.code || nullBoq.data.error}`);

  // ── 3. Một dòng VERIFIED không được làm báo cáo kẹt ────────────────────────
  const sub1 = await api(siteToken, `/api/daily-reports/${d1.data.id}/submit`, { method: 'POST' });
  const ver1 = await api(pmToken, `/api/progress-entries/${w1.data.progress_entry_id}/verify`, { method: 'POST' });
  check('PM verify riêng dòng khối lượng trước khi duyệt báo cáo', ver1.status === 200 && ver1.data.status === 'VERIFIED', `${ver1.status} ${ver1.data.status || ver1.data.error}`);
  const ap1 = await api(pmToken, `/api/daily-reports/${d1.data.id}/approve`, { method: 'POST' });
  check('báo cáo có dòng đã VERIFIED vẫn duyệt được', sub1.status === 200 && ap1.status === 200 && ap1.data.status === 'APPROVED',
    `${sub1.status} → ${ap1.status} ${ap1.data.code || ap1.data.status}`);

  // ── 4. Four-eyes phải kiểm từng dòng, không chỉ header ────────────────────
  const d2 = await newReport('2026-12-02');
  const w2 = await api(pmToken, `/api/daily-reports/${d2.data.id}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b1.data.id, qty: 5 }),
  });
  const pmEntrySubmit = await api(pmToken, `/api/progress-entries/${w2.data.progress_entry_id}/submit`, { method: 'POST' });
  const siteSub2 = await api(siteToken, `/api/daily-reports/${d2.data.id}/submit`, { method: 'POST' });
  check('PM trình riêng dòng, site trình báo cáo', w2.status === 201 && pmEntrySubmit.status === 200 && siteSub2.status === 200,
    `${w2.status}/${pmEntrySubmit.status}/${siteSub2.status}`);
  const pmApprove2 = await api(pmToken, `/api/daily-reports/${d2.data.id}/approve`, { method: 'POST' });
  check('PM không duyệt được dòng do chính mình trình (four-eyes từng dòng)',
    pmApprove2.status === 403 && pmApprove2.data.code === 'SELF_APPROVAL_FORBIDDEN',
    `${pmApprove2.status} ${pmApprove2.data.code || pmApprove2.data.status}`);
  const adminApprove2 = await api(admin, `/api/daily-reports/${d2.data.id}/approve`, { method: 'POST' });
  check('admin duyệt thay báo cáo đó', adminApprove2.status === 200, `${adminApprove2.status}`);

  // ── 5. Đổi BOQ của activity đang có progress entry ────────────────────────
  const act2 = await api(admin, `/api/projects/${pid}/construction/activities`, {
    method: 'POST', body: JSON.stringify({ code: 'P55-A2', name_vi: 'Lắp thép', boq_item_id: b1.data.id, duration_days: 5 }),
  });
  const e5 = await api(siteToken, `/api/projects/${pid}/construction/progress-entries`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b1.data.id, activity_id: act2.data.id, entry_date: '2026-12-03', qty: 3 }),
  });
  const moveAct = await api(admin, `/api/activities/${act2.data.id}`, { method: 'PATCH', body: JSON.stringify({ boq_item_id: b2.data.id }) });
  check('đổi BOQ activity còn progress entry → 409 rõ ràng', moveAct.status === 409 && moveAct.data.code === 'ACTIVITY_HAS_PROGRESS_ENTRIES',
    `${moveAct.status} ${moveAct.data.code || moveAct.data.error}`);
  const sub5 = await api(siteToken, `/api/progress-entries/${e5.data.id}/submit`, { method: 'POST' });
  check('entry vẫn trình được sau khi bị chặn đổi BOQ', e5.status === 201 && sub5.status === 200, `${e5.status}/${sub5.status} ${sub5.data.error || ''}`);

  // ── 6. Dòng nhập Excel (không progress_entry_id) không chặn duyệt ────────
  const d3 = await newReport('2026-12-04');
  await s.db.query(
    "INSERT INTO daily_work_items (daily_report_id, ordinal, name_vi) VALUES ($1, 1, 'Dòng nhập từ Excel')",
    [d3.data.id],
  );
  const sub3 = await api(siteToken, `/api/daily-reports/${d3.data.id}/submit`, { method: 'POST' });
  const ap3 = await api(pmToken, `/api/daily-reports/${d3.data.id}/approve`, { method: 'POST' });
  check('báo cáo nhập Excel (không progress entry) vẫn duyệt được',
    sub3.status === 200 && ap3.status === 200 && ap3.data.status === 'APPROVED',
    `${sub3.status} → ${ap3.status} ${ap3.data.code || ap3.data.status}`);

  // ── 12. Báo cáo CLOSED không được chặn ngày ──────────────────────────────
  const d4 = await newReport('2026-12-05');
  const void4 = await api(pmToken, `/api/daily-reports/${d4.data.id}/void`, { method: 'POST', body: JSON.stringify({ reason: 'Nhập nhầm' }) });
  const again = await newReport('2026-12-05');
  check('sau khi huỷ báo cáo, tạo được bản mới trong cùng ngày',
    void4.status === 200 && again.status === 200 && again.data.status === 'DRAFT' && again.data.id !== d4.data.id,
    `void=${void4.status} new=${again.status} id=${again.data.id}/${d4.data.id} status=${again.data.status}`);

  // ── 10. PUT KPI version đã đóng ───────────────────────────────────────────
  const k1 = await api(admin, `/api/projects/${pid}/kpi-targets`, {
    method: 'POST', body: JSON.stringify({ kpi_code: 'P55-KPI', name_vi: 'KPI P5.5', target_value: 10 }),
  });
  const k2 = await api(admin, `/api/kpi-targets/${k1.data.id}`, { method: 'PUT', body: JSON.stringify({ target_value: 20 }) });
  const staleKpi = await api(admin, `/api/kpi-targets/${k1.data.id}`, { method: 'PUT', body: JSON.stringify({ target_value: 30 }) });
  check('PUT phiên bản KPI đã đóng → 409 tường minh (không 500)',
    k1.status === 200 && k2.status === 200 && staleKpi.status === 409 && staleKpi.data.code === 'KPI_VERSION_CLOSED',
    `${k1.status}/${k2.status}/${staleKpi.status} ${staleKpi.data.code || staleKpi.data.error}`);

  // ── 11. PATCH scenario chỉ đổi tên khi target NULL ───────────────────────
  const scenario = await s.db.query(
    `INSERT INTO schedule_scenarios (project_id, name, target_end_date, policy, result, status)
     VALUES ($1, 'scenario target null', NULL, '{}', '{}', 'DRAFT') RETURNING id`,
    [pid],
  );
  const rename = await api(admin, `/api/schedule-scenarios/${scenario.rows[0].id}`, {
    method: 'PATCH', body: JSON.stringify({ name: 'đổi tên thôi' }),
  });
  check('PATCH chỉ đổi tên scenario target NULL → 200, target vẫn NULL',
    rename.status === 200 && rename.data.name === 'đổi tên thôi' && rename.data.target_end_date === null,
    `${rename.status} ${rename.data.error || rename.data.name}`);

  // ── 1. exclude_ids không được tính vào calendar_end ──────────────────────
  const zone = await api(admin, `/api/projects/${pid}/zones`, { method: 'POST', body: JSON.stringify({ code: 'P55-Z' }) });
  const zid = zone.data.id;
  const addItem = (ordinal, name, startOffset, endOffset, pct = 0) => s.db.query(
    `INSERT INTO construction_schedule_items
       (project_id, zone_id, source_sheet, ordinal, name_vi, progress_pct, status, plan_start_date, plan_end_date)
     VALUES ($1,$2,'P55',$3,$4,$5::real,'PENDING', CURRENT_DATE + $6::int, CURRENT_DATE + $7::int) RETURNING id`,
    [pid, zid, ordinal, name, pct, startOffset, endOffset],
  );
  const itemA = await addItem(1, 'A', 0, 4);
  const itemB = await addItem(2, 'B', 4, 9);
  const itemC = await addItem(3, 'C', 9, 12);
  const summary = await addItem(4, 'TỔNG P55', 0, 100, 1);
  const pvSummary = await api(admin, `/api/projects/${pid}/schedule-compress/preview`, {
    method: 'POST', body: JSON.stringify({ target_end_date: localDate(30), policy: { exclude_ids: [summary.rows[0].id] } }),
  });
  check('exclude dòng tổng hợp → preview khả thi, calendar_end không bị dòng đó kéo',
    pvSummary.status === 201 && pvSummary.data.feasible === true && pvSummary.data.calendar_end <= localDate(30),
    `${pvSummary.status} feasible=${pvSummary.data.feasible} end=${pvSummary.data.calendar_end} target=${localDate(30)}`);

  // ── 7. auto-chain đua với cạnh ngược không được tạo chu trình ─────────────
  const p2 = await api(admin, '/api/projects', { method: 'POST', body: JSON.stringify({ code: `P55-G-${Date.now()}`, name_vi: 'Graph P5.5' }) });
  const gpid = p2.data.id;
  const gz = await api(admin, `/api/projects/${gpid}/zones`, { method: 'POST', body: JSON.stringify({ code: 'GZ' }) });
  const gzid = gz.data.id;
  const graphItems = [];
  for (const [ord, name, a, b] of [[1, 'GA', 0, 4], [2, 'GB', 4, 9], [3, 'GC', 9, 12]]) {
    const r = await s.db.query(
      `INSERT INTO construction_schedule_items
         (project_id, zone_id, source_sheet, ordinal, name_vi, progress_pct, status, plan_start_date, plan_end_date)
       VALUES ($1,$2,'P55G',$3,$4,0,'PENDING', CURRENT_DATE + $5::int, CURRENT_DATE + $6::int) RETURNING id`,
      [gpid, gzid, ord, name, a, b],
    );
    graphItems.push(r.rows[0].id);
  }
  const [ga, gb, gc] = graphItems;
  // Trigger làm chậm đúng lượt INSERT ga→gb để chen được cạnh ngược gc→ga vào
  // giữa lúc đọc đồ thị và lúc ghi (đúng cửa sổ đua của lỗi).
  await s.db.query(`
    CREATE OR REPLACE FUNCTION p55_slow_link() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.predecessor_id = ${Number(ga)} AND NEW.successor_id = ${Number(gb)} THEN PERFORM pg_sleep(2); END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER p55_slow_link BEFORE INSERT ON schedule_links
      FOR EACH ROW EXECUTE FUNCTION p55_slow_link();
  `);
  try {
    const chainP = api(admin, `/api/projects/${gpid}/schedule-links/auto-chain`, { method: 'POST', body: JSON.stringify({ confirm: true }) });
    // Chờ backend thật sự chạy INSERT (đang ngủ trong trigger), không đoán bằng sleep.
    // `pid <> pg_backend_pid()`: câu truy vấn của chính bài kiểm cũng chứa chuỗi
    // 'INSERT INTO schedule_links' trong literal nên nếu không loại mình ra thì
    // vòng dò khớp chính nó và luôn "thấy" insert trước khi server kịp chạy.
    let inserting = '';
    for (let i = 0; i < 100 && !inserting; i++) {
      const r = await s.db.query(
        `SELECT query FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()
            AND state = 'active' AND query LIKE '%INSERT INTO schedule_links%' LIMIT 1`,
      );
      inserting = r.rows[0]?.query || '';
      if (!inserting) await sleep(50);
    }
    check('auto-chain đã vào lượt ghi (backend đang chạy INSERT)', Boolean(inserting),
      inserting ? inserting.replace(/\s+/g, ' ').slice(0, 100) : 'không thấy INSERT trong 5s');
    const reverse = await api(admin, `/api/projects/${gpid}/schedule-links`, {
      method: 'POST', body: JSON.stringify({ predecessor_id: gc, successor_id: ga }),
    });
    const chain = await chainP;
    const links = (await s.db.query('SELECT predecessor_id, successor_id FROM schedule_links WHERE project_id = $1', [gpid])).rows;
    const cycle = findCycle(graphItems.map((id) => ({ id })), links);
    check('cạnh ngược chen giữa auto-chain bị từ chối 422 (không tạo chu trình)',
      reverse.status === 422 && cycle === null,
      `reverse=${reverse.status} ${JSON.stringify(reverse.data)} chain=${chain.status} ${JSON.stringify(chain.data)} links=${JSON.stringify(links)} cycle=${JSON.stringify(cycle)}`);
  } finally {
    await s.db.query('DROP TRIGGER IF EXISTS p55_slow_link ON schedule_links');
    await s.db.query('DROP FUNCTION IF EXISTS p55_slow_link()');
  }

  // ── 9. DELETE scenario đua với apply không được xoá bản APPLIED ──────────
  const raceScenario = await s.db.query(
    `INSERT INTO schedule_scenarios (project_id, name, target_end_date, policy, result, status)
     VALUES ($1, 'scenario đua', CURRENT_DATE + 30, '{}', '{}', 'DRAFT') RETURNING id`,
    [gpid],
  );
  const raceId = raceScenario.rows[0].id;
  const holder = await s.db.connect();
  let del;
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM schedule_scenarios WHERE id = $1 FOR UPDATE', [raceId]);
    const delP = api(admin, `/api/schedule-scenarios/${raceId}`, { method: 'DELETE' });
    check('DELETE đã bị khoá bởi apply giả lập', await waitForBlockedBackend());
    // "Apply" chen vào đúng lúc DELETE đang chờ khoá.
    await holder.query("UPDATE schedule_scenarios SET status = 'APPLIED' WHERE id = $1", [raceId]);
    await holder.query('COMMIT');
    del = await delP;
  } finally {
    holder.release();
  }
  const still = await s.db.query('SELECT status FROM schedule_scenarios WHERE id = $1', [raceId]);
  check('DELETE đua với apply: scenario APPLIED không bị xoá → 409',
    del.status === 409 && still.rows[0]?.status === 'APPLIED',
    `delete=${del.status} còn lại=${still.rows[0]?.status || '(đã xoá)'}`);

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Planning P5.5: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name));
    process.exitCode = 1;
  }
} finally {
  await s.close();
}
