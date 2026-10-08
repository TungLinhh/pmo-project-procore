import XLSX from 'xlsx';

export function validateMappingCsv(csv, { activities, departments }) {
  if (typeof csv !== 'string' || Buffer.byteLength(csv) > 1024 * 1024) throw Object.assign(new Error('CSV exceeds 1 MB'), { status: 422 });
  const workbook = XLSX.read(csv, { type: 'string', raw: true });
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: '', raw: true });
  const headers = (rows.shift() || []).map(value => String(value).trim());
  if (headers.join(',') !== 'activity_code,department' || rows.length > 5000) throw Object.assign(new Error('Expected activity_code,department; maximum 5000 rows'), { status: 422 });
  const seen = new Set();
  return rows.filter(row => row.some(value => String(value).trim())).map((row, index) => {
    const activity_code = String(row[0]).trim(), department = String(row[1]).trim();
    const matches = activities.filter(activity => activity.activity_code === activity_code);
    const activity = matches.length === 1 ? matches[0] : null;
    const departmentMatches = departments.filter(item => item.code === department);
    const errors = [];
    if (!activity) errors.push(matches.length ? 'AMBIGUOUS_ACTIVITY' : 'UNKNOWN_ACTIVITY');
    if (departmentMatches.length !== 1) errors.push('UNKNOWN_DEPARTMENT');
    if (seen.has(activity_code)) errors.push('DUPLICATE_ACTIVITY');
    seen.add(activity_code);
    if (activity && !['TASK', 'GROUP'].includes(activity.item_type)) errors.push('UNKNOWN_LEAF_CLASSIFICATION');
    return { row: index + 2, activity_code, department, activity_id: activity?.id ?? null, department_id: departmentMatches.length === 1 ? departmentMatches[0].id : null, is_leaf: activity ? activity.item_type === 'TASK' : null, errors };
  });
}
