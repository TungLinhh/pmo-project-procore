// Fixture tổng hợp cho test — KHÔNG phải dữ liệu sản phẩm.
//
// Sản phẩm không ship dự án/lịch/bản vẽ mẫu. Những bài e2e cần một dự án có dữ liệu
// để kiểm dashboard/gantt/history gọi hàm này sau khi `init.js` đã migrate.
//
// Toàn bộ dữ liệu sinh bằng `generate_series` quanh ngày hiện tại, không lưu file
// SQL và không phụ thuộc hồ sơ khách hàng. Mã dự án mặc định `TEST-PROJECT`.
//
// Bất biến:
//   - 1 tenant (tenant đầu tiên), 1 admin bootstrap.
//   - 3 zone, 1 WBS gốc.
//   - 864 hạng mục lịch + 864 work item + 864 weight đã duyệt (khớp quy mô cũ
//     để các bài kiểm hiệu năng/history không phải đổi ngưỡng).
//   - 200 shop drawing, 200 vật tư, 30 nhật ký, 3 hợp đồng → 3 hoá đơn → 3 đề nghị
//     thanh toán → 3 lần trả.
import { createHash } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);

export async function seedTestProject(pool, { projectCode = 'TEST-PROJECT', itemCount = 864, drawingCount = 200, materialCount = 200 } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tenant = (await client.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0];
    if (!tenant) throw new Error('fixture: chưa có tenant — chạy init.js trước');
    const tenantId = tenant.id;
    const admin = (await client.query(
      'SELECT id FROM users WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantId],
    )).rows[0];
    if (!admin) throw new Error('fixture: chưa có admin — chạy init.js trước');

    const existing = (await client.query(
      'SELECT id FROM projects WHERE tenant_id = $1 AND code = $2', [tenantId, projectCode],
    )).rows[0];
    if (existing) { await client.query('COMMIT'); return { projectId: existing.id, projectCode, seeded: false }; }

    const project = (await client.query(
    `INSERT INTO projects (tenant_id, code, name_vi, name_en, package, rev_prefix, start_date, end_date)
     VALUES ($1,$2,$3,$4,'MEP','TEST', CURRENT_DATE - 90, CURRENT_DATE + 180)
     RETURNING id`,
    [tenantId, projectCode, 'Dự án kiểm thử', 'Test Project'],
  )).rows[0];
  const projectId = project.id;

  await client.query(
    `INSERT INTO zones (project_id, code, name_vi, name_en) VALUES
       ($1,'Z1','Khu 1','Zone 1'), ($1,'Z2','Khu 2','Zone 2'), ($1,'Z3','Khu 3','Zone 3')`,
    [projectId],
  );
  const wbs = (await client.query(
    `INSERT INTO wbs (project_id, code, name_vi, name_en, level, sort_order)
     VALUES ($1,'WBS-ROOT','Toàn dự án','Project root',0,0) RETURNING id`,
    [projectId],
  )).rows[0];

  await client.query(
    'INSERT INTO project_members (project_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [projectId, admin.id],
  );

  // Hạng mục — cùng quy mô bộ dữ liệu cũ để không phải hạ ngưỡng kiểm thử.
  await client.query(
    `INSERT INTO work_items
       (project_id, wbs_id, code, name_vi, name_en, unit, planned_qty, actual_qty, unit_price,
        zone_id, item_type, progress_pct)
     SELECT $1,$2,'WI-'||g,'Hạng mục '||g,'Work item '||g,'m2',100,
            CASE WHEN g<=($3*0.1)::int THEN 100 ELSE 50 END, 1000,
            (SELECT id FROM zones WHERE project_id=$1 AND code='Z'||((g-1)%3+1)),
            'TASK', CASE WHEN g<=($3*0.1)::int THEN 1 ELSE 0.5 END
     FROM generate_series(1,$3::int) g`,
    [projectId, wbs.id, itemCount],
  );
  await client.query(
    `INSERT INTO construction_schedule_items
       (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal,
        name_vi, name_en, progress_pct, status, plan_start_date, plan_end_date,
        plan_duration_days, work_item_id)
     SELECT $1, z.id, 'FIXTURE', 'I', 1, 0, g,
            'Hoạt động '||g, 'Activity '||g,
            CASE WHEN g<=($2*0.1)::int THEN 1 ELSE 0.5 END,
            CASE WHEN g<=($2*0.1)::int THEN 'COMPLETED' ELSE 'IN_PROGRESS' END,
            CURRENT_DATE - 30 + (g % 20), CURRENT_DATE + 5 + (g % 40), 20, wi.id
     FROM generate_series(1,$2::int) g
     JOIN zones z ON z.project_id=$1 AND z.code='Z'||((g-1)%3+1)
     JOIN work_items wi ON wi.project_id=$1 AND wi.code='WI-'||g`,
    [projectId, itemCount],
  );
  await client.query(
    `INSERT INTO activity_metric_inputs
       (tenant_id, project_id, schedule_item_id, is_leaf, weight, weight_status, weight_signed_by)
     SELECT $2,$1,id,true,1,'APPROVED',$3
     FROM construction_schedule_items WHERE project_id=$1`,
    [projectId, tenantId, admin.id],
  );

  await client.query(
    `INSERT INTO shop_drawings
       (project_id, zone_id, drawing_code, name_vi, status, planned_submit_date, actual_submit_date, approval_date)
     SELECT $1, z.id, 'SHD-'||g, 'Bản vẽ '||g,
            (CASE g%4 WHEN 0 THEN 'DRAFT' WHEN 1 THEN 'SUBMITTED' WHEN 2 THEN 'APPROVED' ELSE 'REJECTED' END)::workflow_status,
            CURRENT_DATE - 40 + (g % 30),
            CASE WHEN g%4<>0 THEN CURRENT_DATE - 20 + (g % 20) END,
            CASE WHEN g%4=2 THEN CURRENT_DATE - 5 END
     FROM generate_series(1,$2::int) g
     JOIN zones z ON z.project_id=$1 AND z.code='Z'||((g-1)%3+1)`,
    [projectId, drawingCount],
  );

  await client.query(
    `INSERT INTO materials
       (project_id, zone_id, material_code, name_vi, procurement_status,
        expected_delivery_at, delivered_at, acceptance_result)
     SELECT $1, z.id, 'MAT-'||g, 'Vật tư '||g,
            (CASE g%5 WHEN 0 THEN 'REQUESTED' WHEN 1 THEN 'PO_ISSUED' WHEN 2 THEN 'IN_TRANSIT' WHEN 3 THEN 'DELIVERED' ELSE 'ACCEPTED' END),
            CURRENT_DATE - 10 + (g % 30),
            CASE WHEN g%5>=3 THEN now() - (g%15) * interval '1 day' END,
            CASE WHEN g%5=4 THEN 'PASS' END
     FROM generate_series(1,$2::int) g
     JOIN zones z ON z.project_id=$1 AND z.code='Z'||((g-1)%3+1)`,
    [projectId, materialCount],
  );

  await client.query(
    `INSERT INTO daily_reports (project_id, report_date, prepared_by, status)
     SELECT $1, CURRENT_DATE - g, 'Fixture', 'APPROVED'::workflow_status
     FROM generate_series(1,30) g`,
    [projectId],
  );
  await client.query(
    `INSERT INTO daily_manpower (daily_report_id, role_code, role_name_vi, headcount)
     SELECT id, 'THO', 'Thợ thi công', CASE WHEN id%7=0 THEN NULL ELSE 10 END
     FROM daily_reports WHERE project_id=$1`,
    [projectId],
  );

  for (let i = 1; i <= 3; i += 1) {
    const c = (await client.query(
      `INSERT INTO contracts (project_id, contract_no, contract_name, signed_date, total_value, status)
       VALUES ($1,$2,$3,CURRENT_DATE - 60,$4,'ACTIVE'::master_status) RETURNING id`,
      [projectId, `TEST-HD-${i}`, `Hợp đồng kiểm thử ${i}`, 1_000_000_000 * i],
    )).rows[0];
    const inv = (await client.query(
      `INSERT INTO invoices (contract_id, invoice_no, invoice_date, amount, vat_amount, status)
       VALUES ($1,$2,CURRENT_DATE - 20,$3,0,'APPROVED'::workflow_status) RETURNING id`,
      [c.id, `TEST-INV-${i}`, 300_000_000 * i],
    )).rows[0];
    const pr = (await client.query(
      `INSERT INTO payment_requests (invoice_id, request_no, request_date, amount, due_date, status, approved_by, approved_date)
       VALUES ($1,$2,CURRENT_DATE - 10,$3,CURRENT_DATE + 10,'APPROVED'::workflow_status,$4,CURRENT_DATE - 5) RETURNING id`,
      [inv.id, `TEST-PR-${i}`, 250_000_000 * i, admin.id],
    )).rows[0];
    await client.query(
      `INSERT INTO payments
         (project_id, payment_request_id, contract_no, invoice_no, amount, paid_amount, due_date, paid_at, status)
       VALUES ($1,$2,$3,$4,$5,$5,CURRENT_DATE + 10, now() - interval '2 days','PAID'::workflow_status)`,
      [projectId, pr.id, `TEST-HD-${i}`, `TEST-INV-${i}`, 200_000_000 * i],
    );
  }

  // Mốc ổn định để test có thể đối chiếu mà không phụ thuộc thứ tự sequence.
  await client.query(
    `INSERT INTO project_metric_policies (project_id, tenant_id, dataset_scope)
     VALUES ($1,$2,'UNKNOWN') ON CONFLICT DO NOTHING`,
    [projectId, tenantId],
  );

  await client.query('COMMIT');
  return { projectId, projectCode, seeded: true, fingerprint: sha(`${projectCode}:${projectId}`) };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/** Tạo các persona test (ceo/pm/pmo/site/technical/procurement/accounting) nếu thiếu. */
export async function seedTestAccounts(pool) {
  const tenant = (await pool.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0];
  if (!tenant) throw new Error('fixture: chưa có tenant — chạy init.js trước');
  const { default: bcrypt } = await import('bcryptjs');
  const hash = await bcrypt.hash('admin123', 10);
  const personas = [
    ['ceo@hbg.com', 'CEO (test)', 'pmo', true],
    ['pm@hbg.com', 'PM (test)', 'pm', false],
    ['pmo@hbg.com', 'PMO (test)', 'pmo', false],
    ['site@hbg.com', 'Site (test)', 'site', false],
    ['technical@hbg.com', 'Technical (test)', 'technical', false],
    ['procurement@hbg.com', 'Procurement (test)', 'procurement', false],
    ['accounting@hbg.com', 'Accounting (test)', 'accounting', false],
  ];
  for (const [email, name, role, isCeo] of personas) {
    const exists = (await pool.query(
      'SELECT id FROM users WHERE tenant_id = $1 AND email = $2', [tenant.id, email],
    )).rows[0];
    if (!exists) {
      await pool.query(
        'INSERT INTO users (tenant_id, email, name, role, is_ceo, password_hash) VALUES ($1,$2,$3,$4,$5,$6)',
        [tenant.id, email, name, role, isCeo, hash],
      );
    }
  }
}

/**
 * Tenant thứ hai (mặc định `PILOT`, plan `small`) + admin + một dự án + zone +
 * phòng ban, để các bài cross-tenant/plan-gate có dữ liệu thật thay vì đòi
 * tenant `PILOT` được provision sẵn trong DB dùng chung.
 *
 * Vì sao không gọi `backend/scripts/provision-tenant.mjs`: bài test chạy
 * in-process trên scratch DB và cần **giá trị trả về** (id) ngay, không muốn
 * spawn tiến trình rồi đoán theo log. Logic ở đây là tập con tối thiểu của CLI
 * đó (tenant + admin + project + zone + phòng ban + membership), giữ idempotent
 * theo `(tenant.code, admin email, project code)`.
 *
 * Mật khẩu admin mặc định `admin123` — cùng quy ước với `seedTestAccounts`.
 */
export async function seedSecondTenant(pool, {
  code = 'PILOT',
  name = `${code} Pilot`,
  plan = 'small',
  adminEmail = `admin@${code.toLowerCase()}.test`,
  projectCode = `${code}-001`,
  zones = ['A', 'B', 'C'],
  departments = [
    { code: 'KT', name_vi: 'Kỹ thuật' },
    { code: 'TC', name_vi: 'Thi công' },
    { code: 'AT', name_vi: 'An toàn' },
    { code: 'VP', name_vi: 'Văn phòng' },
  ],
  password = 'admin123',
} = {}) {
  if (!['small', 'mid', 'enterprise'].includes(plan)) {
    throw new Error(`fixture: plan phải là small|mid|enterprise (got ${plan})`);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let tenant = (await client.query('SELECT id, plan FROM tenants WHERE code = $1', [code])).rows[0];
    if (!tenant) {
      tenant = (await client.query(
        'INSERT INTO tenants (code, name, plan) VALUES ($1,$2,$3) RETURNING id, plan',
        [code, name, plan],
      )).rows[0];
    } else if (tenant.plan !== plan) {
      // Gọi lại sau khi bài khác tạm đổi plan: đưa về đúng plan yêu cầu.
      tenant = (await client.query(
        'UPDATE tenants SET plan = $1 WHERE id = $2 RETURNING id, plan', [plan, tenant.id],
      )).rows[0];
    }

    let admin = (await client.query(
      'SELECT id FROM users WHERE tenant_id = $1 AND email = $2', [tenant.id, adminEmail],
    )).rows[0];
    if (!admin) {
      const { default: bcrypt } = await import('bcryptjs');
      const hash = await bcrypt.hash(password, 10);
      admin = (await client.query(
        'INSERT INTO users (tenant_id, email, name, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [tenant.id, adminEmail, `Admin ${code}`, 'admin', hash],
      )).rows[0];
    }

    let project = (await client.query(
      'SELECT id FROM projects WHERE tenant_id = $1 AND code = $2', [tenant.id, projectCode],
    )).rows[0];
    if (!project) {
      project = (await client.query(
        'INSERT INTO projects (tenant_id, code, name_vi, name_en) VALUES ($1,$2,$3,$4) RETURNING id',
        [tenant.id, projectCode, `Dự án ${projectCode}`, `${code} Project 001`],
      )).rows[0];
    }
    await client.query(
      'INSERT INTO project_members (project_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [project.id, admin.id],
    );

    const zoneIds = [];
    for (const zoneCode of zones) {
      let zone = (await client.query(
        'SELECT id FROM zones WHERE project_id = $1 AND code = $2', [project.id, zoneCode],
      )).rows[0];
      if (!zone) {
        zone = (await client.query(
          'INSERT INTO zones (project_id, code) VALUES ($1,$2) RETURNING id', [project.id, zoneCode],
        )).rows[0];
      }
      zoneIds.push(zone.id);
    }

    const departmentIds = [];
    for (const dept of departments) {
      let row = (await client.query(
        'SELECT id FROM departments WHERE tenant_id = $1 AND code = $2', [tenant.id, dept.code],
      )).rows[0];
      if (!row) {
        row = (await client.query(
          'INSERT INTO departments (tenant_id, code, name_vi) VALUES ($1,$2,$3) RETURNING id',
          [tenant.id, dept.code, dept.name_vi],
        )).rows[0];
      }
      departmentIds.push(row.id);
    }

    await client.query('COMMIT');
    return {
      tenantId: tenant.id,
      tenantCode: code,
      plan: tenant.plan,
      adminId: admin.id,
      adminEmail,
      projectId: project.id,
      projectCode,
      zoneIds,
      departmentIds,
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
