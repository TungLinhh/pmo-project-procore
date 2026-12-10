import '../tools/require-test-target.mjs';
// Fingerprint generations (BUG_REPORT_ROUND3_VI.md 5.5 / 8):
// 1. the current hash reads no clock (same data on two "today" values → same hash)
//    and every canonical component is part of it;
// 2. a stored legacy hash is accepted ONLY when it is recomputed from the real
//    data and matches; a legacy hash that cannot be verified is reported as
//    `legacy_unverified`, never treated as current, and nothing is written;
// 3. schedule-compress rollback still returns data AND hash to the exact
//    pre-apply state recorded in `schedule_fingerprint_after`.
// Run: node scripts/with-test-db.mjs --task T76 -- node tests/e2e/schedule-fingerprint.mjs
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import {
  scheduleFingerprint, legacyScheduleFingerprint, classifyScheduleFingerprint,
  createBaselineVersion, restoreBaseline, readScheduleRows,
} from '../../backend/src/lib/baseline.js';
import {
  proposalFingerprint, legacyProposalFingerprint, classifyProposalFingerprint,
  requireFreshProposal,
} from '../../backend/src/lib/schedule-proposal.js';
import { localDateStr } from '../../backend/src/lib/dates.js';

let failures = 0;
const check = (name, condition, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  if (!condition) failures++;
};
const section = (title) => console.log(`\n# ${title}`);

// Chạy `fn` trong một ngày giả. Hàm nào đọc "hôm nay" (new Date()/Date.now())
// sẽ thấy giá trị khác nhau giữa hai lần gọi ⇒ hash phải đổi nếu còn phụ thuộc.
async function withFakeToday(iso, fn) {
  const RealDate = globalThis.Date;
  const fixed = RealDate.parse(iso);
  class FakeDate extends RealDate {
    constructor(...args) { if (!args.length) super(fixed); else super(...args); }
    static now() { return fixed; }
  }
  globalThis.Date = FakeDate;
  try { return await fn(); } finally { globalThis.Date = RealDate; }
}

async function withTz(tz, fn) {
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try { return await fn(); } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
}

const s = await scratch({ port: 3547, prefix: 'schedule_fp', fixture: true });
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const today = localDateStr();

async function newProject(label) {
  const tenantId = (await s.db.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0].id;
  const code = `FP-${label}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const project = (await s.db.query(
    "INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,$2,'Synthetic fingerprint') RETURNING id", [tenantId, code],
  )).rows[0].id;
  const zone = (await s.db.query("INSERT INTO zones(project_id,code) VALUES($1,'FPZ') RETURNING id", [project])).rows[0].id;
  return { tenantId, project, zone };
}

async function seedSchedule(project, zone) {
  await s.db.query(
    `INSERT INTO construction_schedule_items
       (project_id, zone_id, source_sheet, ordinal, name_vi, progress_pct, status, plan_start_date, plan_end_date, plan_duration_days)
     VALUES ($1,$2,'FP',1,'Fingerprint A',0.25,'IN_PROGRESS','2026-03-01','2026-03-10',10),
            ($1,$2,'FP',2,'Fingerprint B',0.5,'PENDING','2026-03-11','2026-03-20',10)`,
    [project, zone],
  );
}

try {
  // ---------------------------------------------------------------------
  section('scheduleFingerprint is a pure function of the rows');
  const rows = [
    { id: 2, plan_start_date: '2026-03-01', plan_end_date: '2026-03-10', plan_duration_days: 10, progress_pct: 0.5, status: 'IN_PROGRESS' },
    { id: 1, plan_start_date: '2026-02-01', plan_end_date: '2026-02-10', plan_duration_days: 10, progress_pct: 0.25, status: 'PENDING' },
  ];
  const hashOnDay = (iso) => withFakeToday(iso, () => scheduleFingerprint(rows));
  const dayA = await hashOnDay('2026-01-01T00:00:00Z');
  const dayB = await hashOnDay('2031-12-31T23:59:59Z');
  check('same rows on two different "today" values → same hash', dayA === dayB, `${dayA.slice(0, 12)}… / ${dayB.slice(0, 12)}…`);
  check('row order does not matter', scheduleFingerprint([...rows].reverse()) === dayA);
  const components = [
    ['id', 99], ['plan_start_date', '2026-03-02'], ['plan_end_date', '2026-03-11'],
    ['plan_duration_days', 11], ['progress_pct', 0.51], ['status', 'DONE'],
  ];
  for (const [field, value] of components) {
    const changed = rows.map((row, index) => (index === 0 ? { ...row, [field]: value } : row));
    check(`component ${field} is part of the hash`, scheduleFingerprint(changed) !== dayA);
  }

  // ---------------------------------------------------------------------
  section('proposalFingerprint is a pure function of the inputs');
  const proposal = await newProject('proposal');
  await seedSchedule(proposal.project, proposal.zone);
  const proposalHash = (iso) => withFakeToday(iso, () => proposalFingerprint(s.db, proposal.project, proposal.tenantId));
  const pDayA = await proposalHash('2026-01-01T00:00:00Z');
  const pDayB = await proposalHash('2031-12-31T23:00:00Z');
  check('same inputs on two different "today" values → same hash', pDayA === pDayB, `${pDayA.slice(0, 12)}… / ${pDayB.slice(0, 12)}…`);
  await s.db.query("UPDATE projects SET start_date='2026-01-01' WHERE id=$1", [proposal.project]);
  const pProjectDate = await proposalHash('2026-01-01T00:00:00Z');
  check('project dates are part of the proposal hash', pProjectDate !== pDayA);
  await s.db.query("INSERT INTO site_holidays(tenant_id,holiday_date,name) VALUES($1,'2026-07-07','Synthetic holiday')", [proposal.tenantId]);
  const pCurrent = await proposalHash('2026-01-01T00:00:00Z');
  check('holidays are part of the proposal hash', pCurrent !== pProjectDate);
  const legacyA = await legacyProposalFingerprint(s.db, proposal.project, proposal.tenantId, '2026-05-05');
  const legacyB = await legacyProposalFingerprint(s.db, proposal.project, proposal.tenantId, '2026-05-06');
  check('legacy generation really depended on its anchor', legacyA !== legacyB);
  check('current generation differs from legacy', pCurrent !== legacyA && pCurrent !== legacyB);

  let classified = await classifyProposalFingerprint(s.db, proposal.project, proposal.tenantId, pCurrent);
  check('current proposal hash → current', classified.status === 'current' && classified.matches, classified.status);
  classified = await classifyProposalFingerprint(s.db, proposal.project, proposal.tenantId, legacyA, { anchors: ['2026-05-05'] });
  check('legacy hash + its anchor → legacy_match', classified.status === 'legacy_match' && classified.matches, classified.status);
  classified = await classifyProposalFingerprint(s.db, proposal.project, proposal.tenantId, legacyA, { anchors: ['2026-06-15'] });
  check('legacy hash + a wrong anchor → stale', classified.status === 'stale' && !classified.matches, classified.status);
  classified = await classifyProposalFingerprint(s.db, proposal.project, proposal.tenantId, legacyA);
  check('legacy hash without anchor metadata → legacy_unverified', classified.status === 'legacy_unverified' && !classified.matches, classified.status);

  const scenario = (await s.db.query(
    `INSERT INTO schedule_scenarios(project_id,name,target_end_date,policy,result,status,created_at)
     VALUES($1,'Legacy proposal','2026-12-31','{}'::jsonb,$2,'DRAFT','2026-05-05 10:00:00') RETURNING *`,
    [proposal.project, JSON.stringify({ source_fingerprint: legacyA })],
  )).rows[0];
  await requireFreshProposal(s.db, scenario, proposal.tenantId);
  check('requireFreshProposal accepts a legacy hash anchored by created_at', true);
  await assert.rejects(
    () => requireFreshProposal(s.db, { ...scenario, created_at: '2026-06-15 10:00:00' }, proposal.tenantId),
    (error) => error.status === 409 && error.code === 'STALE',
  );
  check('requireFreshProposal refuses the same legacy hash under a different day', true);

  const firstItem = (await s.db.query('SELECT id FROM construction_schedule_items WHERE project_id=$1 ORDER BY id LIMIT 1', [proposal.project])).rows[0].id;
  await s.db.query('UPDATE construction_schedule_items SET progress_pct=0.9 WHERE id=$1', [firstItem]);
  classified = await classifyProposalFingerprint(s.db, proposal.project, proposal.tenantId, legacyA, { anchors: ['2026-05-05'] });
  check('legacy hash is stale after the inputs changed', classified.status === 'stale', classified.status);

  // ---------------------------------------------------------------------
  section('restoreBaseline: legacy hashes only when verified');
  // Case A: legacy hash of the SAME data is accepted (transition).
  {
    const { project, zone } = await newProject('restore');
    await seedSchedule(project, zone);
    const client = await s.db.connect();
    try {
      const created = await createBaselineVersion(client, { projectId: project });
      const { legacyHash, currentHash } = await withTz('Asia/Ho_Chi_Minh', async () => {
        const live = await readScheduleRows(client, project);
        return { legacyHash: legacyScheduleFingerprint(live), currentHash: scheduleFingerprint(live) };
      });
      check('same +07 rows have two different generations', legacyHash !== currentHash);
      await client.query('UPDATE schedule_baselines SET content_hash=$1 WHERE id=$2', [legacyHash, created.baseline.id]);
      const restored = await withTz('Asia/Ho_Chi_Minh', () => restoreBaseline(client, {
        projectId: project,
        baseline: { ...created.baseline, content_hash: legacyHash },
        expectedContentHash: legacyHash,
      }));
      check('verified legacy hash restores', restored.fingerprint_status === 'legacy_match' && restored.restored === 2, restored.fingerprint_status);
    } finally { client.release(); }
  }

  // Case B: legacy hash but the data changed → STALE, nothing written.
  {
    const { project, zone } = await newProject('stale');
    await seedSchedule(project, zone);
    const client = await s.db.connect();
    try {
      const created = await createBaselineVersion(client, { projectId: project });
      const legacyHash = await withTz('Asia/Ho_Chi_Minh', async () => legacyScheduleFingerprint(await readScheduleRows(client, project)));
      await client.query('UPDATE schedule_baselines SET content_hash=$1 WHERE id=$2', [legacyHash, created.baseline.id]);
      const item = (await client.query('SELECT id FROM construction_schedule_items WHERE project_id=$1 ORDER BY id LIMIT 1', [project])).rows[0].id;
      await client.query("UPDATE construction_schedule_items SET plan_end_date='2026-04-20' WHERE id=$1", [item]);
      const countBefore = Number((await client.query('SELECT count(*) AS n FROM schedule_baselines WHERE project_id=$1', [project])).rows[0].n);
      await assert.rejects(
        () => withTz('Asia/Ho_Chi_Minh', () => restoreBaseline(client, {
          projectId: project,
          baseline: { ...created.baseline, content_hash: legacyHash },
          expectedContentHash: legacyHash,
        })),
        (error) => error.status === 409 && error.code === 'STALE' && error.fingerprint_status === 'stale',
      );
      const countAfter = Number((await client.query('SELECT count(*) AS n FROM schedule_baselines WHERE project_id=$1', [project])).rows[0].n);
      const endDate = localDateStr((await client.query('SELECT plan_end_date FROM construction_schedule_items WHERE id=$1', [item])).rows[0].plan_end_date);
      check('changed data with a legacy hash → STALE', true);
      check('STALE refusal writes nothing', countBefore === countAfter && endDate === '2026-04-20', `baselines ${countBefore}->${countAfter}, end ${endDate}`);
    } finally { client.release(); }
  }

  // Case C: hash from an unknown generation → legacy_unverified, nothing written.
  {
    const { project, zone } = await newProject('unverified');
    await seedSchedule(project, zone);
    const client = await s.db.connect();
    try {
      const created = await createBaselineVersion(client, { projectId: project });
      const unknown = 'f'.repeat(64);
      await client.query('UPDATE schedule_baselines SET content_hash=$1 WHERE id=$2', [unknown, created.baseline.id]);
      const countBefore = Number((await client.query('SELECT count(*) AS n FROM schedule_baselines WHERE project_id=$1', [project])).rows[0].n);
      await assert.rejects(
        () => restoreBaseline(client, {
          projectId: project,
          baseline: { ...created.baseline, content_hash: unknown },
          expectedContentHash: unknown,
        }),
        (error) => error.status === 409 && error.code === 'LEGACY_UNVERIFIED' && error.fingerprint_status === 'legacy_unverified',
      );
      const countAfter = Number((await client.query('SELECT count(*) AS n FROM schedule_baselines WHERE project_id=$1', [project])).rows[0].n);
      check('unknown-generation hash is legacy_unverified, not current', countBefore === countAfter);
      check('unverified refusal writes nothing', countBefore === countAfter, `baselines ${countBefore}->${countAfter}`);
    } finally { client.release(); }
  }

  // Case D: a current-generation hash behaves exactly as before.
  {
    const { project, zone } = await newProject('current');
    await seedSchedule(project, zone);
    const client = await s.db.connect();
    try {
      const created = await createBaselineVersion(client, { projectId: project });
      const restored = await restoreBaseline(client, {
        projectId: project, baseline: created.baseline, expectedContentHash: created.fingerprint,
      });
      check('current-generation restore unchanged', restored.fingerprint_status === 'current' && restored.restored === 2, restored.fingerprint_status);
    } finally { client.release(); }
  }

  // ---------------------------------------------------------------------
  section('schedule-compress: rollback returns data and hash to the pre-apply state');
  await s.start({ AI_JOB_WORKER_DISABLED: '1' });
  const login = await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  }).then((response) => response.json());
  assert.ok(login.token, 'admin login');
  const api = async (method, path, body) => {
    const response = await fetch(`${s.base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${login.token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const created = await api('POST', '/api/projects', { code: `FP-CMP-${Date.now()}`, name_vi: 'Synthetic compression' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const compressProject = created.body.id;
  const compressZone = (await api('POST', `/api/projects/${compressProject}/zones`, { code: 'Z1' })).body.id;
  await s.db.query(
    `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, ordinal, name_vi, progress_pct, status, plan_start_date, plan_end_date)
     VALUES ($1,$2,'CMP',1,'A',0,'PENDING',CURRENT_DATE,CURRENT_DATE+4),
            ($1,$2,'CMP',2,'B',0,'PENDING',CURRENT_DATE+4,CURRENT_DATE+9),
            ($1,$2,'CMP',3,'C',0,'PENDING',CURRENT_DATE+9,CURRENT_DATE+12)`,
    [compressProject, compressZone],
  );
  const chained = await api('POST', `/api/projects/${compressProject}/schedule-links/auto-chain`, { confirm: true });
  assert.equal(chained.body?.created, 2, JSON.stringify(chained.body));
  const scheduleRows = async () => (await s.db.query(
    'SELECT id, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status FROM construction_schedule_items WHERE project_id=$1 ORDER BY id',
    [compressProject],
  )).rows;
  const beforeRows = await scheduleRows();
  const beforeHash = scheduleFingerprint(beforeRows);
  const preview = await api('POST', `/api/projects/${compressProject}/schedule-compress/preview`, { target_end_date: addDays(today, 8) });
  assert.equal(preview.status, 201, JSON.stringify(preview.body));
  assert.equal(preview.body.feasible, true, JSON.stringify({ feasible: preview.body.feasible }));
  const applied = await api('POST', `/api/schedule-scenarios/${preview.body.scenario_id}/apply`, { reason: 'Reviewed regression fixture' });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  const stored = (await s.db.query('SELECT result FROM schedule_scenarios WHERE id=$1', [preview.body.scenario_id])).rows[0].result;
  const afterRows = await scheduleRows();
  const afterHash = scheduleFingerprint(afterRows);
  check('dates actually moved', beforeHash !== afterHash);
  check('schedule_fingerprint_after is the hash of the applied rows', stored.schedule_fingerprint_after === afterHash);
  const rolledBack = await api('POST', `/api/schedule-scenarios/${preview.body.scenario_id}/rollback`, { reason: 'Reviewed regression fixture' });
  assert.equal(rolledBack.status, 200, JSON.stringify(rolledBack.body));
  const restoredRows = await scheduleRows();
  check('rollback returns the data to the pre-apply state', scheduleFingerprint(restoredRows) === beforeHash);
  check('rollback returns the hash to the pre-apply state', scheduleFingerprint(restoredRows) === scheduleFingerprint(beforeRows));
} finally {
  await s.close();
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exitCode = failures ? 1 : 0;
