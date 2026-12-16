import { authorizedFetch } from '../api/index.js';
import { toast } from '../components/toast.js';
import { t } from '../i18n/index.js';

export async function downloadUploadFile(uploadId, fallbackName) {
  if (!uploadId) return;
  try {
    const res = await authorizedFetch(`/api/uploads/${encodeURIComponent(uploadId)}/download`);
    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const match = /filename\*?=(?:UTF-8''|"?)([^";]+)/i.exec(disp);
    const filename = match ? decodeURIComponent(match[1].replace(/"/g, '')) : (fallbackName || `upload-${uploadId}`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    toast.error(t('prov.err_download') + (e?.message || ''));
  }
}

export function pillarTargetsForDocType(docType, projectId) {
  const q = projectId ? `?project=${projectId}` : '';
  const type = String(docType || '').toLowerCase();
  const targets = [];
  if (['shop_drawing', 'rfa_log', 'shop_master', 'business_process'].includes(type)) {
    targets.push({ to: `/hq/submittals${q}`, labelKey: 'prov.pillar_shop' });
  } else if (type === 'material_supply') {
    targets.push({ to: `/hq/procurement${q}`, labelKey: 'prov.pillar_material' });
    targets.push({ to: `/hq/submittals${q}`, labelKey: 'prov.pillar_shop' });
  } else if (['construction_schedule', 'daily_report', 'manpower_master_plan', 'work_management'].includes(type)) {
    targets.push({ to: `/hq/progress${q}`, labelKey: 'prov.pillar_progress' });
  } else if (['supplier_payment', 'payment_ar', 'payment_progress'].includes(type)) {
    targets.push({ to: `/hq/payment${q}`, labelKey: 'prov.pillar_payment' });
  }
  if (projectId) {
    targets.push({ to: `/hq${q}`, labelKey: 'prov.pillar_control' });
    targets.push({ to: `/hq/command${q}`, labelKey: 'prov.pillar_command' });
  }
  return targets;
}
