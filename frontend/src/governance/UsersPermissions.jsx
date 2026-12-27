import { useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { request, requestPage } from '../api/index.js';
import DataState from '../components/DataState.jsx';
import { toast } from '../components/toast.js';
import { t, th, useLang } from '../i18n/index.js';

const roleLabel = (user) => t(user.is_ceo ? 'settings.role.ceo' : `settings.role.${String(user.role || '').toLowerCase()}`);
// Ô chọn bộ phận phải thấy cả bộ phận ngoài 500 dòng đầu: tải hết các trang
// của danh mục (route trần 500/trang, tổng ở X-Total-Count).
async function fetchAllDepartments() {
  const rows = [];
  for (let offset = 0; ;) {
    const page = await requestPage(`/master-data/departments?limit=500&offset=${offset}`);
    rows.push(...page.rows);
    offset += page.rows.length;
    if (!page.rows.length || page.total == null || offset >= page.total) break;
  }
  return rows;
}

export default function UsersPermissions() {
  useLang();
  const [busyId, setBusyId] = useState(null);
  const [retry, setRetry] = useState(0);
  const { data, error: failure, loading, setData } = useAsyncResource(retry, async () => {
    const [userRows, deptRows] = await Promise.all([request('/admin/users'), fetchAllDepartments()]);
    return { users: Array.isArray(userRows) ? userRows : [], departments: Array.isArray(deptRows) ? deptRows : [] };
  });
  const users = data?.users;
  const departments = data?.departments || [];
  const error = failure && (failure.message || t('settings.users_load_failed'));

  async function changeDepartment(userId, departmentId) {
    setBusyId(userId);
    try {
      await request(`/admin/users/${userId}`, {
        method: 'PATCH',
        body: { department_id: departmentId ? Number(departmentId) : null },
      });
      setData((current) => ({ ...current, users: current.users.map((user) => user.id === userId
        ? { ...user, department_id: departmentId ? Number(departmentId) : null } : user) }));
    } catch (e) {
      toast.error(`${t('settings.users_save_failed')}: ${e.message}`);
    } finally { setBusyId(null); }
  }

  if (error) return <DataState kind="error" reason={error} retry={() => setRetry((n) => n + 1)} />;
  if (loading || !users) return <DataState kind="loading" />;

  return <section className="section" data-testid="settings-users-table">
    <p className="meta">{t('settings.users_scope')}</p>
    <div className="data-table"><div className="data-table-body"><table>
      <thead><tr><th scope="col">{th('Người dùng')}</th><th scope="col">{t('settings.role_heading')}</th><th scope="col">{t('settings.department_heading')}</th></tr></thead>
      <tbody>
        {users.map((user) => <tr key={user.id}>
          <td>{user.name || user.full_name || user.email}<div className="meta">{user.email}</div></td>
          <td>{roleLabel(user)}</td>
          <td><select aria-label={`${t('settings.department_heading')}: ${user.name || user.email}`}
            value={user.department_id || ''} disabled={busyId === user.id}
            onChange={(event) => changeDepartment(user.id, event.target.value)}>
            <option value="">{t('settings.no_department')}</option>
            {departments.map((department) => <option key={department.id} value={department.id}>{department.code} · {department.name_vi}</option>)}
          </select></td>
        </tr>)}
        {users.length === 0 && <tr><td colSpan={3}>{t('settings.users_empty')}</td></tr>}
      </tbody>
    </table></div></div>
  </section>;
}
