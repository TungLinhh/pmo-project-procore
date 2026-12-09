import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';

// PostgreSQL DATE is a local-midnight Date in node-postgres. Exercise the
// positive timezone used by the product, including dates at bucket boundaries.
process.env.TZ = 'Asia/Ho_Chi_Minh';
const s = await scratch({ port: 3594, prefix: 'control_curves' });
const checks = [];
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  checks.push({ name, ok, actual, expected });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
};

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const base = s.env.BASE_URL;
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const user = (await s.db.query('SELECT id, tenant_id FROM users ORDER BY id LIMIT 1')).rows[0];
  const tenant = user.tenant_id;
  const pid = (await s.db.query(
    "INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,'CURVES-REG','Curve regression') RETURNING id", [tenant],
  )).rows[0].id;
  const get = async (path) => {
    const res = await fetch(`${base}/api/projects/${pid}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200, `${path}: ${await res.clone().text()}`);
    return res.json();
  };
  const last = (curve) => curve.values.at(-1) ?? null;
  const boq = (await s.db.query(
    `INSERT INTO boq_items(tenant_id,project_id,code,contract_qty,unit_rate,created_by)
     VALUES($1,$2,'BOQ-A',100,10,$3) RETURNING id`, [tenant, pid, user.id],
  )).rows[0].id;
  await s.db.query(
    `INSERT INTO activities(tenant_id,project_id,boq_item_id,code,planned_start,planned_end,duration_days,created_by)
     VALUES($1,$2,$3,'ACT-A','2026-11-01','2026-11-10',10,$4),
           ($1,$2,$3,'ACT-B','2026-11-11','2026-11-20',10,$4)`, [tenant, pid, boq, user.id],
  );
  await s.db.query(
    `INSERT INTO progress_entries(tenant_id,project_id,boq_item_id,entry_date,qty,status,verified_at,created_by)
     VALUES($1,$2,$3,'2026-11-12',25,'VERIFIED','2026-11-12T03:00:00Z',$4),
           ($1,$2,$3,'2026-11-15',75,'SUBMITTED',NULL,$4)`, [tenant, pid, boq, user.id],
  );
  const vendor = (await s.db.query(
    "INSERT INTO vendors(tenant_id,code,name) VALUES($1,'CURVES-VENDOR','Curve supplier') RETURNING id", [tenant],
  )).rows[0].id;
  const wh = (await s.db.query(
    "INSERT INTO warehouses(tenant_id,project_id,code,name_vi) VALUES($1,$2,'CURVES-WH','Curve warehouse') RETURNING id", [tenant, pid],
  )).rows[0].id;
  const po = (await s.db.query(
    `INSERT INTO purchase_orders(tenant_id,project_id,vendor_id,code,order_date,status,created_by)
     VALUES($1,$2,$3,'CURVES-PO','2026-11-01','PARTIALLY_RECEIVED',$4) RETURNING id`, [tenant, pid, vendor, user.id],
  )).rows[0].id;
  const line = (await s.db.query(
    `INSERT INTO purchase_order_lines(tenant_id,purchase_order_id,material_code,name_vi,qty,unit_price)
     VALUES($1,$2,'MAT-A','Material A',100,10) RETURNING id`, [tenant, po],
  )).rows[0].id;
  const receipt = async (code, date, qty, status = 'POSTED') => {
    const gr = (await s.db.query(
      `INSERT INTO goods_receipts(tenant_id,project_id,purchase_order_id,warehouse_id,code,received_date,status,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [tenant, pid, po, wh, code, date, status, user.id],
    )).rows[0].id;
    await s.db.query(
      'INSERT INTO goods_receipt_lines(tenant_id,goods_receipt_id,purchase_order_line_id,qty_received) VALUES($1,$2,$3,$4)',
      [tenant, gr, line, qty],
    );
  };
  await receipt('GR-1', '2026-11-03', 20);
  await receipt('GR-DRAFT', '2026-11-04', 80, 'DRAFT');
  let curves = await get('s-curves');
  check('DATE keeps local calendar day', curves.material.planned.labels[0], '2026-11-01');
  check('partial receipt earns only received value', last(curves.material.actual), 200);
  check('multiple activities do not duplicate BOQ value', last(curves.construction.planned), 1000);
  check('partial VERIFIED quantity enters actual curve', last(curves.construction.actual), 250);

  await receipt('GR-2', '2026-11-17', 30);
  curves = await get('s-curves');
  check('separate deliveries keep their dates and values', curves.material.actual.values, [200, 200, 500]);
  await s.db.query(
    `INSERT INTO progress_entries(tenant_id,project_id,boq_item_id,entry_date,qty,status,verified_at,created_by)
     VALUES($1,$2,$3,'2026-11-25',100,'VERIFIED','2026-11-25T03:00:00Z',$4)`, [tenant, pid, boq, user.id],
  );
  curves = await get('s-curves');
  check('construction actual caps contract value once', last(curves.construction.actual), 1000);

  await s.db.query('UPDATE boq_items SET unit_rate=NULL WHERE id=$1', [boq]);
  curves = await get('s-curves');
  check('duration fallback uses the same weight as progress-summary', last(curves.construction.planned), 20);
  check('duration actual uses the same capped weight', last(curves.construction.actual), 20);

  await s.db.query("INSERT INTO materials(project_id,material_code,name_vi) VALUES($1,'LEGACY-MAT','Legacy material')", [pid]);
  await s.db.query("UPDATE purchase_orders SET status='CANCELLED' WHERE id=$1", [po]);
  await s.db.query(
    `INSERT INTO submittals(tenant_id,project_id,type,code,status,created_by)
     VALUES($1,$2,'SHOP_DRAWING','VOID-SUB','VOID',$3)`, [tenant, pid, user.id],
  );
  await s.db.query("INSERT INTO zones(project_id,code) VALUES($1,'LEGACY-Z')", [pid]);
  await s.db.query(
    `INSERT INTO shop_drawings(project_id,zone_id,drawing_code,status,approval_date)
     VALUES($1,(SELECT id FROM zones WHERE project_id=$1 LIMIT 1),'LEGACY-SD','APPROVED',CURRENT_DATE)`, [pid],
  );
  await s.db.query(
    `INSERT INTO ncrs(tenant_id,project_id,code,title_vi,status,created_by)
     VALUES($1,$2,'CLOSED-NCR','Closed NCR','CLOSED',$3)`, [tenant, pid, user.id],
  );
  const health = await get('health');
  // Bất biến mới (source-of-truth): PO CANCELLED không phải dòng có nghĩa ⇒ miền
  // mua hàng vẫn là legacy và 1 dòng materials hiển thị. Trước đây chỉ cần có PO
  // (kể cả đã huỷ) là miền thành v2 và legacy bị ẩn.
  check('cancelled POs do not force v2; legacy material stays visible', health.metrics.material_total, 1);
  check('cancelled POs leave procurement on legacy', health.sources.material, 'legacy');
  // Bug 2026-12-07: submittal VOID là dòng đã xoá mềm, không chứng minh dự án
  // đã dùng v2; nếu tính nó là v2 thì shop drawing legacy bị bỏ và gate về 0.
  check('voided submittals fall back to the legacy source', health.sources.shop, 'legacy');
  check('voided submittals do not hide legacy shop drawings', health.metrics.shop_total, 1);
  check('closed NCR retains quality source', health.sources.quality, 'quality_v2');
  check('closed NCR is not counted as open', health.metrics.ncr_open, 0);
  assert.equal(checks.filter((c) => !c.ok).length, 0, JSON.stringify(checks.filter((c) => !c.ok)));
} finally {
  await s.close();
}
