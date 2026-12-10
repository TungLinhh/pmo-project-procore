import '../tools/require-test-target.mjs';
// Bất biến thuần của lib/pillar-sim.js, gọi thẳng hàm (không HTTP, không DB):
//   1. rủi ro là CÙNG một hàm trên mọi trục: nén càng nhiều ⇒ risk không giảm;
//   2. progress chỉ có một thang: lưu 0..1, hiển thị qua toProgressPct();
//   3. ngày nghiệp vụ không phụ thuộc TZ của tiến trình (đo ở UTC và +07);
//   4. không có hạng mục đọc được ⇒ "chưa đủ dữ liệu", không báo ok với mốc bịa.
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  SIM_TYPES, riskOf, simCTL02, simCTL05, simulate,
} from '../../backend/src/lib/pillar-sim.js';
import { addDaysStr, businessToday } from '../../backend/src/lib/dates.js';
import { toProgressPct } from '../../backend/src/lib/progress-presentation.js';

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS — ${name}${detail ? `: ${detail}` : ''}`); }
  else { fail++; console.log(`  FAIL — ${name}${detail ? `: ${detail}` : ''}`); }
};

const RANK = { LOW: 0, MED: 1, HIGH: 2 };
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const today = businessToday();
const day = (n) => addDaysStr(today, n);
// DB DATE rows arrive as Date objects; keep that shape here so the date path
// is exercised like production instead of passing strings it never sees.
const dateAt = (n) => new Date(day(n) + 'T00:00:00Z');

// ── 1. Risk: một hàm, đơn điệu theo mức nén ─────────────────────────────────
for (const floatDays of [0, 30, null]) {
  let prev = -1;
  const seen = [];
  for (const days of [0, 10, 20, 40]) {
    const risk = riskOf(days, floatDays);
    seen.push(`${days}:${risk}`);
    const rank = RANK[risk];
    ok(`riskOf đơn điệu khi nén tăng (float=${floatDays}, nén ${days})`, rank >= prev, seen.join(' '));
    prev = rank;
  }
}
ok('riskOf(40, 0) = HIGH (ca đo của báo lỗi)', riskOf(40, 0) === 'HIGH', riskOf(40, 0));

const ctl05Base = (progress = 0) => {
  const item = {
    id: 1, plan_start_date: dateAt(-30), plan_end_date: dateAt(170), plan_duration_days: 400,
    progress_pct: progress, status: 'IN_PROGRESS', actual_start_date: null,
  };
  return {
    completion: day(200), manpower_rate: 10, float_days: 30, outstanding: 0,
    items: [item], all_items: [{ ...item }], links: [],
  };
};
let prevRisk = -1;
for (const delta of [5, 11, 25, 50]) {
  const base = ctl05Base();
  const out = simCTL05(base, { delta_pct: delta });
  ok(`CTL-05 +${delta}% chạy được`, out.ok === true, out.error || '');
  if (!out.ok) continue;
  const cut = -Number(out.deltas.completion_shift_days);
  const expected = riskOf(cut, base.float_days);
  ok(`CTL-05 +${delta}% risk khớp riskOf cùng trục (nén ${cut} ngày)`, out.risk === expected, `got ${out.risk}, riskOf=${expected}`);
  ok(`CTL-05 +${delta}% risk không giảm khi nén tăng`, RANK[out.risk] >= prevRisk, `hạng ${prevRisk} → ${RANK[out.risk]}`);
  prevRisk = RANK[out.risk];
}
const extended = simCTL05(ctl05Base(), { delta_pct: -20 });
const extension = Number(extended.deltas?.completion_shift_days);
ok('CTL-05 −20% risk khớp riskOf cùng trục mở rộng', extended.risk === riskOf(extension, 30), `lùi ${extension} ngày: got ${extended.risk}, riskOf=${riskOf(extension, 30)}`);

// ── 2. Progress: một thang, 0..1 lưu DB, % chỉ để hiển thị ────────────────────
ok('toProgressPct(0.5) = 50', toProgressPct(0.5) === 50, String(toProgressPct(0.5)));
ok('toProgressPct(50) = 50 (dòng legacy thang %)', toProgressPct(50) === 50, String(toProgressPct(50)));

const oneItemBase = (progress) => {
  const item = {
    id: 1, plan_start_date: dateAt(-10), plan_end_date: dateAt(90), plan_duration_days: 100,
    progress_pct: progress, status: 'IN_PROGRESS', actual_start_date: null,
  };
  return { completion: day(200), open_items: 1, manpower_rate: 10, outstanding: 0, float_days: null, items: [item], all_items: [{ ...item }], links: [] };
};
const compressed = (progress) => simCTL02(oneItemBase(progress), { cut_days: 10 });
const atHalf = compressed(0.5);
ok('CTL-02: 0.5 (50%) chưa xong ⇒ vẫn nén được', atHalf.ok === true && (atHalf.after?.cpm?.per_item || []).some((p) => p.id === 1), atHalf.error || JSON.stringify(atHalf.after?.cpm?.per_item));
const atLegacy50 = compressed(50);
ok('CTL-02: 50 (thang % cũ, = 50%) không bị coi là khoá', atLegacy50.ok === true && (atLegacy50.after?.cpm?.per_item || []).some((p) => p.id === 1), atLegacy50.error || JSON.stringify(atLegacy50.after?.cpm?.per_item));
const atDone = compressed(1);
ok('CTL-02: 1 (100%) = xong ⇒ khoá, không nén', atDone.ok === false, atDone.error || 'unexpectedly compressed');

// ── 3. Ngày: cùng instant/dữ liệu ⇒ cùng ngày nghiệp vụ ở UTC và +07 ────────
ok('businessToday bất biến với TZ tiến trình cho 2026-12-10T17:30Z',
  businessToday(new Date('2026-12-10T17:30:00Z')) === '2026-12-11',
  businessToday(new Date('2026-12-10T17:30:00Z')));

const tzScript = `
import { simCTL02 } from ${JSON.stringify(pathToFileURL(resolve(REPO, 'backend/src/lib/pillar-sim.js')).href)};
import { addDaysStr, businessToday } from ${JSON.stringify(pathToFileURL(resolve(REPO, 'backend/src/lib/dates.js')).href)};
const instant = new Date('2026-12-10T17:30:00Z');
const [y, mo, d] = process.env.TZ_DATE.split('-').map(Number);
const item = {
  id: 1, plan_start_date: new Date(y, mo - 1, d), plan_end_date: new Date(y, mo - 1, d + 9),
  plan_duration_days: 10, progress_pct: 0, status: 'IN_PROGRESS', actual_start_date: null,
};
const base = {
  completion: addDaysStr(process.env.TZ_DATE, 300), open_items: 1, manpower_rate: 10,
  outstanding: 0, float_days: null, items: [item], all_items: [{ ...item }], links: [],
};
const out = simCTL02(base, { cut_days: 2 });
console.log(JSON.stringify({
  tz: process.env.TZ,
  businessToday: businessToday(instant),
  start: out.after?.cpm?.calendar_updates?.[1]?.new_start ?? null,
  ok: out.ok,
}));
`;
const tzDate = day(400);
const runTz = (tz) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', tzScript], {
  cwd: REPO, env: { ...process.env, TZ: tz, TZ_DATE: tzDate }, encoding: 'utf8',
}).trim());
const utc = runTz('UTC');
const vn = runTz('Asia/Ho_Chi_Minh');
ok('TZ: cùng instant ⇒ cùng ngày nghiệp vụ ở UTC và +07',
  utc.businessToday === vn.businessToday && utc.businessToday === '2026-12-11',
  `UTC=${utc.businessToday} +07=${vn.businessToday}`);
ok('TZ: DATE lúc nửa đêm local giữ nguyên ngày khi vào mô phỏng',
  utc.start === tzDate && vn.start === tzDate,
  `expected=${tzDate} UTC=${utc.start} +07=${vn.start}`);

// ── 4. Không có hạng mục ⇒ chưa đủ dữ liệu, không mốc bịa ────────────────────
const v2Only = {
  completion: null, open_items: 0, items: [], all_items: [], links: [],
  sources: { schedule: 'legacy', schedule_v2_available: true, progress: { source: 'v2' } },
  data_quality: [],
};
const contractKeys = [
  'completion', 'open_items', 'manpower_rate', 'outstanding', 'cash_in_total', 'cash_due_now',
  'cash_remaining', 'end_date', 'float_days', 'unready_drawings', 'pending_materials', 'items',
  'all_items', 'links', 'synthetic', 'schedule_fingerprint', 'dependency_fingerprint',
  'data_status', 'milestones', 'sources', 'data_quality',
];
for (const type of SIM_TYPES) {
  const out = simulate(type, v2Only, {});
  ok(`${type}: trạng thái INSUFFICIENT_DATA`, out.status === 'INSUFFICIENT_DATA', String(out.status));
  ok(`${type}: milestones rỗng, after.completion null (không bịa)`,
    Array.isArray(out.milestones) && out.milestones.length === 0 && out.after?.completion === null,
    JSON.stringify({ milestones: out.milestones, after: out.after }));
  const missing = contractKeys.filter((key) => !(key in (out.baseline || {})));
  ok(`${type}: baseline đủ hợp đồng khoá, giá trị thiếu là null tường minh`,
    missing.length === 0 && out.baseline.completion === null && out.baseline.end_date === null
      && out.baseline.pending_materials === null && out.baseline.float_days === null,
    JSON.stringify({ missing, baseline: out.baseline }));
  ok(`${type}: data_quality nêu lý do + vẫn trả sources`,
    (out.data_quality || []).some((q) => q.code === 'NO_SCHEDULE_ITEMS') && out.sources?.schedule_v2_available === true,
    JSON.stringify({ dq: out.data_quality, sources: out.sources }));
}
const readyBaseline = {
  completion: day(30), open_items: 1, manpower_rate: 10, outstanding: 0, float_days: null,
  items: [{ id: 1 }], all_items: [{ id: 1 }], links: [],
  sources: { schedule: 'legacy' }, data_quality: [],
};
const insufficient = simulate('CTL-01', v2Only, {});
const sufficient = simulate('CTL-01', readyBaseline, { extend_days: 1 });
ok('cùng bộ khoá envelope dù đủ hay thiếu dữ liệu',
  JSON.stringify(Object.keys(insufficient).sort()) === JSON.stringify(Object.keys(sufficient).sort()),
  JSON.stringify(Object.keys(sufficient).sort()));
ok('đủ dữ liệu ⇒ status OK và có mốc thật',
  sufficient.status === 'OK' && sufficient.after.completion === day(31),
  JSON.stringify({ status: sufficient.status, after: sufficient.after?.completion }));
const noMilestone = simulate('CTL-01', { items: [{ id: 1 }], all_items: [{ id: 1 }], completion: null }, { extend_days: 1 });
ok('có hạng mục nhưng thiếu mốc hoàn thành ⇒ chưa đủ dữ liệu, không RangeError',
  noMilestone.status === 'INSUFFICIENT_DATA' && noMilestone.after?.completion === null
    && (noMilestone.data_quality || []).some((r) => r.code === 'NO_COMPLETION_MILESTONE'),
  JSON.stringify({ status: noMilestone.status, after: noMilestone.after, dq: noMilestone.data_quality }));

console.log(fail ? `\n${fail} FAILURE(S)` : `\nALL PASS (${pass})`);
process.exit(fail ? 1 : 0);
