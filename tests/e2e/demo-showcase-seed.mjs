import '../tools/require-test-target.mjs';
// Bài kiểm cho script seed DEMO tổng hợp (scripts/demo-showcase-seed.mjs):
// seed phải tạo đúng 6 dự án DEMO-*, DEMO-01 đủ hoạt động v2 mà không có dòng
// legacy construction_schedule_items, submittal quá hạn tồn tại, zone có
// polygon thật; chạy lại là idempotent; --clean dọn sạch về 0.
//
// Chạy: node scripts/with-test-db.mjs --task T99 -- node tests/e2e/demo-showcase-seed.mjs
//
// Child kế thừa env của tiến trình kiểm (with-test-db đặt DATABASE_URL chủ sở
// hữu cho scratch DB) — script seed yêu cầu DATABASE_URL tường minh nên bài
// này cũng khẳng định biến đó có mặt trước khi spawn.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { api, loginAs, psql, ok, summary, ROOT } from './lib.mjs';

const SEED_SCRIPT = join(ROOT, 'scripts/demo-showcase-seed.mjs');

function runSeed(...extraArgs) {
  const r = spawnSync(process.execPath, [SEED_SCRIPT, ...extraArgs], {
    cwd: ROOT,
    env: process.env,
    encoding: 'utf8',
    timeout: 180_000,
  });
  return {
    status: r.status,
    out: `${r.stdout || ''}${r.stderr || ''}`,
    error: r.error ? String(r.error.message || r.error) : null,
  };
}

const num = (sql) => Number(psql(sql));
const demo01Id = () => psql(`SELECT id::text FROM projects WHERE code = 'DEMO-01' ORDER BY id LIMIT 1`);

try {
  ok(Boolean(process.env.DATABASE_URL), 'DATABASE_URL có trong env tiến trình kiểm (child seed kế thừa)');
  const token = await loginAs('admin@hbg.com');
  ok(Boolean(token), 'đăng nhập admin@hbg.com được (server scratch đã lên)');
  const me = token ? await api('/api/me', { headers: { Authorization: `Bearer ${token}` } }) : { status: 0, data: null };
  ok(me.status === 200, `GET /api/me trả 200 (got ${me.status})`);

  // Dọn trạng thái sót từ lần chạy trước (nếu có) để khẳng định đếm tuyệt đối.
  const preClean = runSeed('--clean');
  ok(preClean.status === 0, `dọn trước bằng --clean exit 0 (got ${preClean.status}) ${preClean.error || ''}`.trim());

  const seeded = runSeed();
  ok(seeded.status === 0, `seed lần 1 exit 0 (got ${seeded.status})`);
  ok(seeded.out.includes('DEMO-01'), 'output seed chứa DEMO-01');
  if (seeded.status !== 0) console.log(seeded.out.slice(-2000));

  const projectCount = num(`SELECT count(*)::int FROM projects WHERE code LIKE 'DEMO-%'`);
  ok(projectCount === 6, `có đúng 6 dự án DEMO-* (got ${projectCount})`);

  const id01 = demo01Id();
  ok(Boolean(id01), `tìm thấy DEMO-01 (id=${id01 || 'trống'})`);

  const activities01 = id01 ? num(`SELECT count(*)::int FROM activities WHERE project_id = ${Number(id01)}`) : 0;
  ok(activities01 >= 14, `DEMO-01 có >=14 activities v2 (got ${activities01})`);

  const csi01 = id01 ? num(`SELECT count(*)::int FROM construction_schedule_items WHERE project_id = ${Number(id01)}`) : -1;
  ok(csi01 === 0, `DEMO-01 có 0 dòng construction_schedule_items legacy (got ${csi01})`);

  const overdueSubmittals = id01
    ? num(`SELECT count(*)::int FROM submittals WHERE project_id = ${Number(id01)} AND status = 'SUBMITTED' AND submitted_at < now() - interval '7 days'`)
    : 0;
  ok(overdueSubmittals > 0, `DEMO-01 tồn tại submittal SUBMITTED đã quá 7 ngày (got ${overdueSubmittals})`);

  // Polygon: cột phải TỒN TẠI sau migrate 9999cq rồi mọi zone DEMO-01 đều có
  // hình học. Thiếu cột là FAIL tường minh (không bỏ qua im lặng) theo bài học
  // "một khẳng định chỉ có tác dụng khi nó có thể đỏ".
  const polygonCol = num(`SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'zones' AND column_name = 'polygon'`);
  if (polygonCol === 0) {
    ok(false, 'FAIL-CỌC: cột zones.polygon CHƯA tồn tại — migration 9999cq chưa áp dụng trên DB này; seed đã bỏ qua polygon theo probe-guard');
  } else if (id01) {
    const zonesTotal = num(`SELECT count(*)::int FROM zones WHERE project_id = ${Number(id01)}`);
    const zonesWithPolygon = num(`SELECT count(*)::int FROM zones WHERE project_id = ${Number(id01)} AND polygon IS NOT NULL`);
    ok(zonesTotal === 4 && zonesWithPolygon === 4,
      `DEMO-01 có 4 zone và cả 4 đều có polygon non-null (got ${zonesWithPolygon}/${zonesTotal})`);
  } else {
    ok(false, 'không kiểm được polygon vì thiếu DEMO-01');
  }

  const again = runSeed();
  ok(again.status === 0, `seed lần 2 exit 0 (got ${again.status})`);
  const projectCountAfter = num(`SELECT count(*)::int FROM projects WHERE code LIKE 'DEMO-%'`);
  ok(projectCountAfter === projectCount, `idempotent: số dự án DEMO-* không đổi sau lần 2 (${projectCount} → ${projectCountAfter})`);

  const cleaned = runSeed('--clean');
  ok(cleaned.status === 0, `--clean exit 0 (got ${cleaned.status})`);
  const afterClean = num(`SELECT count(*)::int FROM projects WHERE code LIKE 'DEMO-%'`);
  ok(afterClean === 0, `--clean xoá hết dự án DEMO-* (còn ${afterClean})`);
} finally {
  // Dọn kể cả khi có khẳng định đỏ/giữa chừng: DEMO-* không được rò sang bài khác.
  const fin = runSeed('--clean');
  if (fin.status !== 0) {
    console.error(`[demo-showcase-seed] dọn cuối bằng --clean thất bại (exit ${fin.status}): ${fin.out.slice(-500)}`);
  }
}

summary();
