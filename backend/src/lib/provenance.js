// Tenant-scoped provenance resolver: maps metric/AI source records back to
// exact domain rows and their originating uploaded files (SHA-256, filename,
// sheet name, download URL). Never fabricates a file link when recorded in-app.

const UPLOAD_ID_RE = /upload\s*#(\d+)/i;

export function extractUploadIdFromText(text) {
  if (!text) return null;
  const m = UPLOAD_ID_RE.exec(String(text));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const PILLAR_BY_TYPE = {
  submittal: 'shop_drawings',
  shop_drawing: 'shop_drawings',
  rfi: 'shop_drawings',
  material_submittal: 'materials',
  material_submittal_v2: 'materials',
  material: 'materials',
  purchase_order: 'materials',
  purchase_order_line: 'materials',
  schedule_item: 'construction',
  construction_schedule_item: 'construction',
  activity: 'construction',
  work_item: 'construction',
  boq_item: 'construction',
  daily_report: 'construction',
  daily_note: 'construction',
  daily_work_item: 'construction',
  payment_request: 'payments',
  payment: 'payments',
  contract: 'payments',
  invoice: 'payments',
  ar_contract: 'payments',
  ar_line: 'payments',
  issue: 'issues',
  ncr: 'issues',
  project: 'project',
};

function idsOf(records, types) {
  const out = new Set();
  for (const r of records) {
    if (!types.includes(r.resource_type)) continue;
    const id = Number(r.resource_id);
    if (Number.isSafeInteger(id) && id > 0) out.add(id);
  }
  return [...out];
}

function filePayload(up, sourceSheet = null) {
  if (!up) return null;
  return {
    upload_id: Number(up.id),
    filename: up.original_filename,
    relative_path: up.relative_path || null,
    source_sheet: sourceSheet || null,
    file_hash: up.file_hash || null,
    uploaded_at: up.created_at || null,
    doc_type: up.expected_doc_type || null,
    status: up.status || null,
    download_url: `/api/uploads/${up.id}/download`,
  };
}

export async function resolveRecordProvenance(db, tenantId, records = []) {
  if (!Array.isArray(records) || records.length === 0 || !tenantId) return [];
  const tid = Number(tenantId);

  const metaByKey = new Map();
  const uploadIdsToFetch = new Set();
  const addUpload = (uid) => {
    const n = Number(uid);
    if (Number.isSafeInteger(n) && n > 0) uploadIdsToFetch.add(n);
  };

  // 1) submittals + material_submittal_v2
  const submittalIds = idsOf(records, ['submittal', 'material_submittal_v2']);
  if (submittalIds.length) {
    const rows = await db.prepare(
      'SELECT id, project_id, type, code, title_vi, title_en, upload_id FROM submittals WHERE tenant_id = ? AND id = ANY(?::int[])',
    ).allAsync(tid, submittalIds);
    for (const row of rows) {
      addUpload(row.upload_id);
      const pillar = row.type === 'MATERIAL' ? 'materials' : 'shop_drawings';
      const entry = {
        code: row.code || null,
        label: [row.code, row.title_vi || row.title_en].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar,
        upload_id: row.upload_id ? Number(row.upload_id) : null,
        source_sheet: null,
      };
      metaByKey.set(`submittal:${row.id}`, entry);
      metaByKey.set(`material_submittal_v2:${row.id}`, entry);
    }
  }

  // 2) shop_drawings
  const shopIds = idsOf(records, ['shop_drawing']);
  if (shopIds.length) {
    const rows = await db.prepare(
      `SELECT t.id, t.project_id, t.drawing_code, t.name_vi, t.name_en, t.upload_id, t.source_sheet
       FROM shop_drawings t JOIN projects p ON p.id = t.project_id
       WHERE p.tenant_id = ? AND t.id = ANY(?::int[])`,
    ).allAsync(tid, shopIds);
    for (const row of rows) {
      addUpload(row.upload_id);
      metaByKey.set(`shop_drawing:${row.id}`, {
        code: row.drawing_code || null,
        label: [row.drawing_code, row.name_vi || row.name_en].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'shop_drawings',
        upload_id: row.upload_id ? Number(row.upload_id) : null,
        source_sheet: row.source_sheet || null,
      });
    }
  }

  // 3) materials
  const matIds = idsOf(records, ['material']);
  if (matIds.length) {
    const rows = await db.prepare(
      `SELECT t.id, t.project_id, t.material_code, t.name_vi, t.name_en, t.upload_id, t.source_sheet
       FROM materials t JOIN projects p ON p.id = t.project_id
       WHERE p.tenant_id = ? AND t.id = ANY(?::int[])`,
    ).allAsync(tid, matIds);
    for (const row of rows) {
      addUpload(row.upload_id);
      metaByKey.set(`material:${row.id}`, {
        code: row.material_code || null,
        label: [row.material_code, row.name_vi || row.name_en].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'materials',
        upload_id: row.upload_id ? Number(row.upload_id) : null,
        source_sheet: row.source_sheet || null,
      });
    }
  }

  // 4) construction_schedule_items (schedule_item + construction_schedule_item)
  const schedIds = idsOf(records, ['schedule_item', 'construction_schedule_item']);
  if (schedIds.length) {
    const rows = await db.prepare(
      `SELECT t.id, t.project_id, t.level_roman, t.level_arabic, t.name_vi, t.name_en, t.upload_id, t.source_sheet
       FROM construction_schedule_items t JOIN projects p ON p.id = t.project_id
       WHERE p.tenant_id = ? AND t.id = ANY(?::int[])`,
    ).allAsync(tid, schedIds);
    for (const row of rows) {
      addUpload(row.upload_id);
      const code = row.level_roman || (row.level_arabic != null ? String(row.level_arabic) : null);
      const entry = {
        code,
        label: [code, row.name_vi || row.name_en].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'construction',
        upload_id: row.upload_id ? Number(row.upload_id) : null,
        source_sheet: row.source_sheet || null,
      };
      metaByKey.set(`schedule_item:${row.id}`, entry);
      metaByKey.set(`construction_schedule_item:${row.id}`, entry);
    }
  }

  // 5) activities (resolve upload via matching schedule item or project schedule upload)
  const actIds = idsOf(records, ['activity']);
  if (actIds.length) {
    const rows = await db.prepare(
      `SELECT a.id, a.project_id, a.code, a.name_vi,
              (SELECT csi.upload_id FROM construction_schedule_items csi
                WHERE csi.project_id = a.project_id AND csi.upload_id IS NOT NULL
                  AND (csi.name_vi = a.name_vi OR csi.level_roman = a.code)
                ORDER BY csi.id DESC LIMIT 1) AS match_upload_id,
              (SELECT csi.source_sheet FROM construction_schedule_items csi
                WHERE csi.project_id = a.project_id AND csi.upload_id IS NOT NULL
                  AND (csi.name_vi = a.name_vi OR csi.level_roman = a.code)
                ORDER BY csi.id DESC LIMIT 1) AS match_sheet,
              (SELECT f.id FROM file_uploads f
                WHERE f.tenant_id = a.tenant_id AND f.project_id = a.project_id
                  AND f.expected_doc_type = 'construction_schedule' AND f.status IN ('SUCCESS','PARTIAL')
                ORDER BY f.id DESC LIMIT 1) AS project_upload_id
       FROM activities a
       WHERE a.tenant_id = ? AND a.id = ANY(?::int[])`,
    ).allAsync(tid, actIds);
    for (const row of rows) {
      const uid = row.match_upload_id || row.project_upload_id || null;
      const inferred = !row.match_upload_id && !!row.project_upload_id;
      addUpload(uid);
      metaByKey.set(`activity:${row.id}`, {
        code: row.code || null,
        label: [row.code, row.name_vi].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'construction',
        upload_id: uid ? Number(uid) : null,
        source_sheet: row.match_sheet || null,
        inferred,
      });
    }
  }

  // 6) purchase_order_line & purchase_order
  const poLineIds = idsOf(records, ['purchase_order_line']);
  if (poLineIds.length) {
    const rows = await db.prepare(
      `SELECT pol.id, po.project_id, pol.material_code, pol.name_vi, po.code AS po_code,
              mr.note AS mr_note,
              (SELECT m.upload_id FROM materials m WHERE m.project_id = po.project_id AND m.material_code = pol.material_code AND m.upload_id IS NOT NULL ORDER BY m.id DESC LIMIT 1) AS mat_upload_id,
              (SELECT m.source_sheet FROM materials m WHERE m.project_id = po.project_id AND m.material_code = pol.material_code AND m.upload_id IS NOT NULL ORDER BY m.id DESC LIMIT 1) AS mat_sheet,
              (SELECT s.upload_id FROM submittals s WHERE s.project_id = po.project_id AND s.code = ('MSB-' || pol.material_code) AND s.upload_id IS NOT NULL ORDER BY s.id DESC LIMIT 1) AS sub_upload_id,
              (SELECT f.id FROM file_uploads f WHERE f.tenant_id = po.tenant_id AND f.project_id = po.project_id AND f.expected_doc_type = 'material_supply' AND f.status IN ('SUCCESS','PARTIAL') ORDER BY f.id DESC LIMIT 1) AS proj_mat_upload_id
       FROM purchase_order_lines pol
       JOIN purchase_orders po ON po.id = pol.purchase_order_id
       LEFT JOIN material_requests mr ON mr.id = po.material_request_id
       WHERE pol.tenant_id = ? AND pol.id = ANY(?::int[])`,
    ).allAsync(tid, poLineIds);
    for (const row of rows) {
      const explicitUid = row.mat_upload_id || row.sub_upload_id || extractUploadIdFromText(row.mr_note);
      const uid = explicitUid || row.proj_mat_upload_id || null;
      addUpload(uid);
      metaByKey.set(`purchase_order_line:${row.id}`, {
        code: row.material_code || row.po_code || null,
        label: [row.material_code, row.name_vi].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'materials',
        upload_id: uid ? Number(uid) : null,
        source_sheet: row.mat_sheet || null,
        inferred: !explicitUid && !!row.proj_mat_upload_id,
      });
    }
  }

  const poIds = idsOf(records, ['purchase_order']);
  if (poIds.length) {
    const rows = await db.prepare(
      `SELECT po.id, po.project_id, po.code, mr.note AS mr_note,
              (SELECT f.id FROM file_uploads f WHERE f.tenant_id = po.tenant_id AND f.project_id = po.project_id AND f.expected_doc_type = 'material_supply' AND f.status IN ('SUCCESS','PARTIAL') ORDER BY f.id DESC LIMIT 1) AS proj_mat_upload_id
       FROM purchase_orders po
       LEFT JOIN material_requests mr ON mr.id = po.material_request_id
       WHERE po.tenant_id = ? AND po.id = ANY(?::int[])`,
    ).allAsync(tid, poIds);
    for (const row of rows) {
      const explicitUid = extractUploadIdFromText(row.mr_note);
      const uid = explicitUid || row.proj_mat_upload_id || null;
      addUpload(uid);
      metaByKey.set(`purchase_order:${row.id}`, {
        code: row.code || null,
        label: row.code || `PO #${row.id}`,
        pillar: 'materials',
        upload_id: uid ? Number(uid) : null,
        source_sheet: null,
        inferred: !explicitUid && !!row.proj_mat_upload_id,
      });
    }
  }

  // 7) payment_request
  const prIds = idsOf(records, ['payment_request']);
  if (prIds.length) {
    const rows = await db.prepare(
      `SELECT pr.id, pr.request_no, pr.notes, c.contract_no, c.project_id,
              (SELECT f.id FROM file_uploads f
                WHERE f.tenant_id = p.tenant_id AND f.project_id = p.id
                  AND f.expected_doc_type IN ('supplier_payment','payment_ar','payment_progress')
                  AND f.status IN ('SUCCESS','PARTIAL')
                ORDER BY f.id DESC LIMIT 1) AS proj_pay_upload_id
       FROM payment_requests pr
       JOIN invoices i ON i.id = pr.invoice_id
       JOIN contracts c ON c.id = i.contract_id
       JOIN projects p ON p.id = c.project_id
       WHERE p.tenant_id = ? AND pr.id = ANY(?::int[])`,
    ).allAsync(tid, prIds);
    for (const row of rows) {
      const explicitUid = extractUploadIdFromText(row.notes);
      const uid = explicitUid || row.proj_pay_upload_id || null;
      addUpload(uid);
      metaByKey.set(`payment_request:${row.id}`, {
        code: row.request_no || null,
        label: [row.request_no, row.contract_no].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'payments',
        upload_id: uid ? Number(uid) : null,
        source_sheet: null,
        inferred: !explicitUid && !!row.proj_pay_upload_id,
      });
    }
  }

  // 8) ar_contract & ar_line
  const arContractIds = idsOf(records, ['ar_contract']);
  if (arContractIds.length) {
    const rows = await db.prepare(
      `SELECT t.id, t.project_id, t.project_name, t.client_name, t.upload_id, t.source_sheet
       FROM ar_contracts t JOIN projects p ON p.id = t.project_id
       WHERE p.tenant_id = ? AND t.id = ANY(?::int[])`,
    ).allAsync(tid, arContractIds);
    for (const row of rows) {
      addUpload(row.upload_id);
      metaByKey.set(`ar_contract:${row.id}`, {
        code: row.source_sheet || null,
        label: [row.project_name, row.client_name].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'payments',
        upload_id: row.upload_id ? Number(row.upload_id) : null,
        source_sheet: row.source_sheet || null,
      });
    }
  }

  const arLineIds = idsOf(records, ['ar_line']);
  if (arLineIds.length) {
    const rows = await db.prepare(
      `SELECT t.id, t.project_id, t.label, t.ref_no, t.upload_id, t.source_sheet
       FROM ar_lines t JOIN projects p ON p.id = t.project_id
       WHERE p.tenant_id = ? AND t.id = ANY(?::int[])`,
    ).allAsync(tid, arLineIds);
    for (const row of rows) {
      addUpload(row.upload_id);
      metaByKey.set(`ar_line:${row.id}`, {
        code: row.ref_no || null,
        label: [row.label, row.ref_no].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'payments',
        upload_id: row.upload_id ? Number(row.upload_id) : null,
        source_sheet: row.source_sheet || null,
      });
    }
  }

  // 9) issues (trace upstream source_resource -> upload_id if linked)
  const issueIds = idsOf(records, ['issue']);
  if (issueIds.length) {
    const rows = await db.prepare(
      `SELECT i.id, i.project_id, i.title, i.source_resource, i.source_id,
              CASE
                WHEN i.source_id IS NOT NULL AND i.source_resource IN ('schedule_item','construction_schedule_item') THEN (SELECT csi.upload_id FROM construction_schedule_items csi WHERE csi.id = i.source_id AND csi.project_id = i.project_id LIMIT 1)
                WHEN i.source_id IS NOT NULL AND i.source_resource = 'shop_drawing' THEN (SELECT sd.upload_id FROM shop_drawings sd WHERE sd.id = i.source_id AND sd.project_id = i.project_id LIMIT 1)
                WHEN i.source_id IS NOT NULL AND i.source_resource = 'material' THEN (SELECT m.upload_id FROM materials m WHERE m.id = i.source_id AND m.project_id = i.project_id LIMIT 1)
                WHEN i.source_id IS NOT NULL AND i.source_resource = 'submittal' THEN (SELECT s.upload_id FROM submittals s WHERE s.id = i.source_id AND s.project_id = i.project_id LIMIT 1)
                ELSE NULL
              END AS source_upload_id
       FROM issues i
       WHERE i.tenant_id = ? AND i.id = ANY(?::int[])`,
    ).allAsync(tid, issueIds);
    for (const row of rows) {
      addUpload(row.source_upload_id);
      metaByKey.set(`issue:${row.id}`, {
        code: `ISSUE-${row.id}`,
        label: row.title || `Issue #${row.id}`,
        pillar: 'issues',
        upload_id: row.source_upload_id ? Number(row.source_upload_id) : null,
        source_sheet: null,
      });
    }
  }

  // 10) daily_report, daily_note, daily_work_item
  const drIds = idsOf(records, ['daily_report', 'daily_note']);
  if (drIds.length) {
    const rows = await db.prepare(
      `SELECT dr.id, dr.project_id, dr.report_date::text AS report_date, dr.source_sheet_name,
              (SELECT f.id FROM file_uploads f
                WHERE f.tenant_id = p.tenant_id AND f.project_id = p.id
                  AND f.expected_doc_type = 'daily_report' AND f.status IN ('SUCCESS','PARTIAL')
                ORDER BY f.id DESC LIMIT 1) AS proj_dr_upload_id
       FROM daily_reports dr JOIN projects p ON p.id = dr.project_id
       WHERE p.tenant_id = ? AND dr.id = ANY(?::int[])`,
    ).allAsync(tid, drIds);
    for (const row of rows) {
      addUpload(row.proj_dr_upload_id);
      const entry = {
        code: row.report_date || null,
        label: [row.report_date, row.source_sheet_name].filter(Boolean).join(' · ') || `Báo cáo ngày #${row.id}`,
        pillar: 'construction',
        upload_id: row.proj_dr_upload_id ? Number(row.proj_dr_upload_id) : null,
        source_sheet: row.source_sheet_name || null,
        inferred: !!row.proj_dr_upload_id,
      };
      metaByKey.set(`daily_report:${row.id}`, entry);
      metaByKey.set(`daily_note:${row.id}`, entry);
    }
  }

  const dwiIds = idsOf(records, ['daily_work_item']);
  if (dwiIds.length) {
    const rows = await db.prepare(
      `SELECT dw.id, dr.project_id, dw.name_vi, dr.report_date::text AS report_date, dr.source_sheet_name,
              (SELECT f.id FROM file_uploads f
                WHERE f.tenant_id = p.tenant_id AND f.project_id = p.id
                  AND f.expected_doc_type = 'daily_report' AND f.status IN ('SUCCESS','PARTIAL')
                ORDER BY f.id DESC LIMIT 1) AS proj_dr_upload_id
       FROM daily_work_items dw
       JOIN daily_reports dr ON dr.id = dw.daily_report_id
       JOIN projects p ON p.id = dr.project_id
       WHERE p.tenant_id = ? AND dw.id = ANY(?::int[])`,
    ).allAsync(tid, dwiIds);
    for (const row of rows) {
      addUpload(row.proj_dr_upload_id);
      metaByKey.set(`daily_work_item:${row.id}`, {
        code: row.report_date || null,
        label: [row.name_vi, row.report_date].filter(Boolean).join(' · ') || `#${row.id}`,
        pillar: 'construction',
        upload_id: row.proj_dr_upload_id ? Number(row.proj_dr_upload_id) : null,
        source_sheet: row.source_sheet_name || null,
        inferred: !!row.proj_dr_upload_id,
      });
    }
  }

  // 11) projects
  const projIds = idsOf(records, ['project']);
  if (projIds.length) {
    const rows = await db.prepare(
      'SELECT id, code, name_vi, name_en FROM projects WHERE tenant_id = ? AND id = ANY(?::int[])',
    ).allAsync(tid, projIds);
    for (const row of rows) {
      metaByKey.set(`project:${row.id}`, {
        code: row.code || null,
        label: [row.code, row.name_vi || row.name_en].filter(Boolean).join(' — ') || `#${row.id}`,
        pillar: 'project',
        upload_id: null,
        source_sheet: null,
      });
    }
  }

  // Batch fetch all referenced file_uploads
  const uploadsById = new Map();
  if (uploadIdsToFetch.size > 0) {
    const upRows = await db.prepare(
      `SELECT id, original_filename, relative_path, file_hash, expected_doc_type, created_at, status
       FROM file_uploads
       WHERE tenant_id = ? AND id = ANY(?::int[])`,
    ).allAsync(tid, [...uploadIdsToFetch]);
    for (const u of upRows) uploadsById.set(Number(u.id), u);
  }

  return records.map((r) => {
    const key = `${r.resource_type}:${r.resource_id}`;
    const info = metaByKey.get(key);
    const up = info?.upload_id ? uploadsById.get(Number(info.upload_id)) : null;
    const sourceFile = filePayload(up, info?.source_sheet || null);
    const inferred = !!(sourceFile && info?.inferred);
    return {
      ...r,
      code: info?.code ?? null,
      label: info?.label ?? `${r.resource_type} #${r.resource_id}`,
      pillar: info?.pillar ?? PILLAR_BY_TYPE[r.resource_type] ?? 'project',
      origin_kind: sourceFile ? (inferred ? 'file_upload_inferred' : 'file_upload') : 'manual_entry',
      inferred,
      source_file: sourceFile ? { ...sourceFile, inferred } : null,
    };
  });
}

export function summarizeSourceFiles(enrichedRecords = []) {
  const byUpload = new Map();
  for (const r of enrichedRecords) {
    const sf = r?.source_file;
    if (!sf?.upload_id) continue;
    let entry = byUpload.get(sf.upload_id);
    if (!entry) {
      entry = {
        upload_id: sf.upload_id,
        filename: sf.filename,
        relative_path: sf.relative_path,
        file_hash: sf.file_hash,
        uploaded_at: sf.uploaded_at,
        doc_type: sf.doc_type,
        status: sf.status,
        download_url: sf.download_url,
        source_sheets: [],
        record_count: 0,
      };
      byUpload.set(sf.upload_id, entry);
    }
    entry.record_count += 1;
    if (sf.source_sheet && !entry.source_sheets.includes(sf.source_sheet)) {
      entry.source_sheets.push(sf.source_sheet);
    }
  }
  return [...byUpload.values()];
}
