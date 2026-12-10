// Kịch bản synthetic cho bài kiểm planner — KHÔNG phải dữ liệu sản phẩm.
//
// Bài `planner-workspace` cần một dự án có đủ hoạt động, định mức, ràng buộc và
// baseline để chạy what-if. Trước đây kịch bản này nằm trong `scripts/demo-scenario.mjs`
// và tạo dự án tên `DEMO-GUIDED`; nay nó là fixture test, sinh bằng code trên scratch DB.
//
// Bất biến:
//   - dự án `TEST-GUIDED`, 4 hoạt động, 2 tổ, 7 ngày/tuần (khai báo synthetic),
//   - 1 định mức bê tông 2 m3/công/ngày, 1 baseline đã duyệt,
//   - không đọc file seed, không phụ thuộc dữ liệu khách hàng.
import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { resolveTestTarget } from './test-target.mjs';

const day = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

export async function seedScenario(pool) {
  const c = await pool.connect();
  try {
    const db = (await c.query('SELECT current_database() n')).rows[0].n;
    if (!/^pmo_(guided_)?test_/.test(db)) throw Error('Chỉ chạy trên scratch database pmo_test_*/pmo_guided_test_*');
    await c.query('BEGIN');
    await c.query("SELECT pg_advisory_xact_lock(hashtext('TEST-GUIDED-seed'))");

    const tenant = (await c.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0];
    if (!tenant) throw Error('Chưa có tenant — chạy init.js trước');
    const tenantId = tenant.id;

    const old = (await c.query('SELECT id FROM projects WHERE code=$1 AND tenant_id=$2', ['TEST-GUIDED', tenantId])).rows[0];
    if (old) {
      await c.query('COMMIT');
      return { id: old.id, reused: true };
    }

    const owner = (await c.query('SELECT id FROM users WHERE tenant_id=$1 ORDER BY id LIMIT 1', [tenantId])).rows[0]?.id;
    if (!owner) throw Error('Chưa có admin — chạy init.js trước');
    const template = (await c.query('SELECT * FROM projects WHERE tenant_id=$1 ORDER BY id LIMIT 1', [tenantId])).rows[0];
    if (!template) throw Error('Cần một dự án fixture trước — gọi seedTestProject');

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const anchor = day(today, -14);

    // Phòng ban: bootstrap không seed; tạo đủ cho kịch bản nếu thiếu.
    const departments = [];
    for (const [code, name] of [['KT', 'Kỹ thuật'], ['TC', 'Thi công']]) {
      const row = (await c.query(
        `INSERT INTO departments (tenant_id, code, name_vi) VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING RETURNING id`, [tenantId, code, name],
      )).rows[0]
        || (await c.query('SELECT id FROM departments WHERE tenant_id=$1 AND code=$2', [tenantId, code])).rows[0];
      departments.push(row.id);
    }

    const pid = (await c.query(
      `INSERT INTO projects (tenant_id, code, name_vi, name_en, start_date, end_date, package)
       VALUES ($1,'TEST-GUIDED',$2,'Synthetic guided construction',$3,$4,'SYNTHETIC') RETURNING id`,
      [tenantId, `Synthetic · ${template.name_vi}`, anchor, day(anchor, 60)],
    )).rows[0].id;

    const zones = (await c.query(
      "INSERT INTO zones(project_id,code) VALUES($1,'SYN-A'),($1,'SYN-B') RETURNING id", [pid],
    )).rows.map((row) => row.id);

    await c.query(
      `INSERT INTO project_metric_policies
         (project_id,tenant_id,working_weekdays,calendar_source,owner_id,dataset_scope,dataset_note)
       VALUES ($1,$2,ARRAY[1,2,3,4,5,6,7],'Synthetic 7-day calendar, no inferred holidays',$3,'UNKNOWN','Explicit test scenario')`,
      [pid, tenantId, owner],
    );

    const norm = (await c.query(
      `INSERT INTO manual_productivity_norms
         (tenant_id,project_id,trade,unit,output_per_worker_day,source_tag,confidence,owner_id,version,created_by,source_note)
       VALUES ($1,$2,'SYN-CONCRETE','m3',2,'USER_ENTERED','High',$3,1,$3,'Synthetic teaching norm, not field certification')
       RETURNING id`,
      [tenantId, pid, owner],
    )).rows[0].id;

    const names = (await c.query('SELECT name_vi,name_en FROM construction_schedule_items WHERE project_id=$1 ORDER BY id LIMIT 4', [template.id])).rows;
    const activities = [];
    for (let i = 0; i < 4; i += 1) {
      const duration = i < 2 ? 30 : 10;
      const aid = (await c.query(
        `INSERT INTO construction_schedule_items
           (project_id,zone_id,source_sheet,name_vi,name_en,plan_start_date,plan_end_date,plan_duration_days,progress_pct,status)
         VALUES ($1,$2,'FIXTURE',$3,$4,$5,$6,$7,.4,'IN_PROGRESS') RETURNING id`,
        [pid, zones[i < 2 ? 0 : 1], `Synthetic ${i + 1} · ${names[i]?.name_vi || 'Slab'}`, `Synthetic ${i + 1} · ${names[i]?.name_en || 'Slab'}`, anchor, day(anchor, duration), duration],
      )).rows[0].id;
      const wid = (await c.query(
        `INSERT INTO work_items (project_id,code,name_vi,planned_qty,actual_qty,unit,source_schedule_item_id,zone_id,item_type)
         VALUES ($1,$2,'Synthetic work',100,40,'m3',$3,$4,'TASK') RETURNING id`,
        [pid, `SYN-${i + 1}`, aid, zones[i < 2 ? 0 : 1]],
      )).rows[0].id;
      await c.query('UPDATE construction_schedule_items SET work_item_id=$1 WHERE id=$2', [wid, aid]);
      await c.query(
        `INSERT INTO activity_metric_inputs
           (tenant_id,project_id,schedule_item_id,department_id,is_leaf,weight,weight_status,weight_signed_by,quantity,unit,trade)
         VALUES ($1,$2,$3,$4,true,1,'APPROVED',$5,100,'m3','SYN-CONCRETE')`,
        [tenantId, pid, aid, departments[i < 2 ? 0 : 1], owner],
      );
      await c.query(
        `INSERT INTO planner_resource_inputs
           (tenant_id,project_id,activity_id,norm_id,current_daily_workers,max_daily_workers,remobilization_days,ramp_up_days,ramp_up_factor,equipment,source_tag,source_note,status,created_by,approved_by,approved_at)
         VALUES ($1,$2,$3,$4,$5,8,1,1,.5,$6,'USER_ENTERED','Synthetic capacity and ramp-up','APPROVED',$7,$7,now())`,
        [tenantId, pid, aid, norm, i < 2 ? 1 : 3, JSON.stringify({ status: 'AVAILABLE', units: 1, source: 'Synthetic pump' }), owner],
      );
      for (const [date, value] of [[day(today, -28), 0.2], [day(today, -7), 0.35], [today, 0.4]]) {
        const report = (await c.query(
          `INSERT INTO daily_reports (project_id,report_date,status,notes)
           VALUES ($1,$2,'APPROVED','Synthetic progress observation; rain delayed slab')
           ON CONFLICT (project_id,report_date) WHERE status IS DISTINCT FROM 'CLOSED'
           DO UPDATE SET notes=EXCLUDED.notes RETURNING id`,
          [pid, date],
        )).rows[0].id;
        await c.query(
          "INSERT INTO daily_work_items (daily_report_id,work_item_id,name_vi,progress_pct) VALUES ($1,$2,'Synthetic',$3)",
          [report, wid, value],
        );
      }
      activities.push(aid);
    }

    const l = (await c.query(
      "INSERT INTO schedule_links (project_id,predecessor_id,successor_id,link_type,lag_days) VALUES ($1,$2,$3,'FS',0) RETURNING id",
      [pid, activities[0], activities[1]],
    )).rows[0].id;
    await c.query(
      "INSERT INTO schedule_links (project_id,predecessor_id,successor_id,link_type,lag_days) VALUES ($1,$2,$3,'FS',0)",
      [pid, activities[2], activities[3]],
    );
    await c.query(
      'INSERT INTO planner_recovery_certifications (tenant_id,project_id,approved_by,evidence) VALUES ($1,$2,$3,$4)',
      [tenantId, pid, owner, {
        source_id: 'SYN-recovery', source_tag: 'USER_ENTERED',
        overlaps: [{ link_id: l, link_type: 'SS', lag_days: 0 }],
        packages: [{ id: 'SYN-A-first-slab', status: 'APPROVED', source_tag: 'USER_ENTERED', source_id: 'SYN-package', handover_defined: true, activity_ids: [activities[0]] }],
        resources: activities.map((id) => ({ activity_id: id, available_working_days: 15, elapsed_working_days: 0 })),
      }],
    );

    await c.query(
      "INSERT INTO issues (tenant_id,project_id,zone_id,title,body,severity,status,category) VALUES ($1,$2,$3,'Synthetic rain delay','Slab pour delayed by rain; compare recovery alternatives','CRITICAL','OPEN','PROGRESS')",
      [tenantId, pid, zones[0]],
    );
    await c.query(
      "INSERT INTO shop_drawings (project_id,zone_id,drawing_code,name_vi,name_en,status,planned_submit_date,notes) VALUES ($1,$2,'SYN-SHOP','Synthetic slab drawing','Synthetic slab drawing','SUBMITTED',$3,'Synthetic pending review')",
      [pid, zones[0], day(today, -5)],
    );
    await c.query(
      "INSERT INTO materials (project_id,zone_id,material_code,name_vi,name_en,procurement_status,expected_delivery_at,notes) VALUES ($1,$2,'SYN-MAT','Synthetic concrete','Synthetic concrete','PO_ISSUED',$3,'Synthetic delivery forecast')",
      [pid, zones[0], day(today, 2)],
    );

    const vendor = (await c.query('SELECT id FROM vendors ORDER BY id LIMIT 1')).rows[0]?.id;
    const contract = (await c.query(
      "INSERT INTO contracts (project_id,vendor_id,contract_no,contract_name,total_value) VALUES ($1,$2,'SYN-CONTRACT','Synthetic',10000) RETURNING id",
      [pid, vendor],
    )).rows[0].id;
    const invoice = (await c.query(
      "INSERT INTO invoices (contract_id,invoice_no,invoice_date,amount,status) VALUES ($1,'SYN-INVOICE',$2,4000,'APPROVED') RETURNING id",
      [contract, today],
    )).rows[0].id;
    await c.query(
      "INSERT INTO payment_requests (invoice_id,request_no,request_date,amount,due_date,status,notes) VALUES ($1,'SYN-PAY',$2,4000,$3,'PENDING','Synthetic; not actual cost')",
      [invoice, today, day(today, -2)],
    );

    const { createBaselineVersion } = await import('../../backend/src/lib/baseline.js');
    const baseline = await createBaselineVersion(c, { projectId: pid, userId: owner, notes: 'Synthetic initial baseline' });
    await c.query(
      'UPDATE project_metric_policies SET baseline_id=$1, planned_curve_approved=true WHERE project_id=$2',
      [baseline.baseline.id, pid],
    );
    await c.query('COMMIT');
    return {
      id: pid, activities, zones, anchor, today, source_project_id: template.id,
      label: 'SYNTHETIC', scope: 'TEST_FIXTURE', calendar: '7 synthetic working weekdays',
      norm: '2 m3 per worker-day, synthetic only',
    };
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  resolveTestTarget(process.env);
  const url = process.env.DATABASE_URL;
  if (!url || !/^\/pmo_(guided_)?test_/.test(new URL(url).pathname)) {
    throw Error('Chỉ chạy trên scratch database pmo_test_*/pmo_guided_test_*');
  }
  const pool = new pg.Pool({ connectionString: url });
  try {
    console.log(JSON.stringify(await seedScenario(pool)));
  } finally {
    await pool.end();
  }
}
