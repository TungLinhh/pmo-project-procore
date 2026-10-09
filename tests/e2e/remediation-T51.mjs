// T51 — PlanChange real wizard. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T51 -- node tests/e2e/remediation-T51.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const ui = readFileSync(join(ROOT, 'frontend/src/hq/PlanChange.jsx'), 'utf8');

check('kẹp bước URL + bỏ fetch cũ + refresh ép tải', () => {
  assert.ok(ui.includes('projectGen') && ui.includes('sameProject(gen)'), 'thiếu generation guard');
  assert.ok(/draftQueryId > 0 && !draft\) return/.test(ui), 'deep-link đang tải chưa được miễn kẹp');
  assert.ok(ui.includes("setStage('input')") || ui.includes('setStage("input")'), 'kẹp phải về Input');
  assert.ok(ui.includes('listReload') && ui.includes('planner-history-refresh'), 'refresh phải ép tải lại');
  assert.ok(ui.includes('listTotal === 0 ? <PageState kind="empty"'), 'empty không pager');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T51-${nonce.slice(0, 6)}`, 'T51 zone'])).rows[0].id;
const item = (await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status) VALUES ($1,$2,'T51','I',1,0,1,'T51 act','2026-01-05','2026-02-05',20,0.2,'IN_PROGRESS') RETURNING id`, [pid, zone])).rows[0].id;
const hashOfficial = async () => createHash('sha256').update(JSON.stringify([
  (await owner.query('SELECT id, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status FROM construction_schedule_items WHERE project_id = $1 ORDER BY id', [pid])).rows,
  (await owner.query('SELECT end_date::text e FROM projects WHERE id = $1', [pid])).rows,
])).digest('hex');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

await check('tạo decision set (1–2 drafts + lý do), official không đổi', async () => {
  const before = await hashOfficial();
  const r = await fetch(`${BASE}/api/projects/${pid}/decision-sets`, {
    method: 'POST', headers: { ...H(pm), 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({
      reason: 'T51 probe delay',
      request: { delay_event: { activity_id: item, duration_working_days: 5, reason: 'T51 mua vat tu tre' } },
      model_off: true,
    }),
  });
  const cText = await r.text();
  assert.equal(r.status, 201, `create set: got ${r.status} ${cText.slice(0, 200)}`);
  const set = JSON.parse(cText || '{}');
  // B6: 1–2 drafts cũng đủ nếu nêu lý do — unavailable phải có missing cụ thể.
  assert.ok(Array.isArray(set.drafts) && set.drafts.length >= 1, `phải ≥1 draft, got ${set.drafts?.length}`);
  assert.ok(set.recommended_id, 'thiếu recommended_id');
  for (const u of set.unavailable || []) {
    assert.ok((u.missing_inputs || []).length > 0 || u.reason, `unavailable thiếu lý do: ${u.type}`);
  }
  console.log(`    (drafts=${set.drafts.length}, unavailable=${(set.unavailable || []).length} có lý do)`);
  assert.equal(await hashOfficial(), before, 'tạo set không được đổi dữ liệu chính thức');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't51-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel wizard VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
