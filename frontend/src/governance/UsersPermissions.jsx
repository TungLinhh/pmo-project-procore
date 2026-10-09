import { useEffect, useState } from 'react';
import { request } from '../api/index.js';
import DataState from '../components/DataState.jsx';
import { toast } from '../components/Toast.jsx';
import { t, th, useLang } from '../i18n/index.js';

const roleLabel = (user) => t(user.is_ceo ? 'settings.role.ceo' : `settings.role.${String(user.role || '').toLowerCase()}`);

export default function UsersPermissions() {
  useLang();
  const [users, setUsers] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    setError('');
    Promise.all([request('/admin/users'), request('/master-data/departments')])
      .then(([userRows, deptRows]) => {
        if (!live) return;
        setUsers(Array.isArray(userRows) ? userRows : []);
        setDepartments(Array.isArray(deptRows) ? deptRows : []);
      })
      .catch((e) => { if (live) { setUsers(null); setError(e.message || t('settings.users_load_failed')); } });
    return () => { live = false; };
  }, [retry]);

  async function changeDepartment(userId, departmentId) {
    setBusyId(userId);
    try {
      await request(`/admin/users/${userId}`, {
        method: 'PATCH',
        body: { department_id: departmentId ? Number(departmentId) : null },
      });
      setUsers((rows) => rows.map((user) => user.id === userId
        ? { ...user, department_id: departmentId ? Number(departmentId) : null }
        : user));
    } catch (e) {
      toast.error(`${t('settings.users_save_failed')}: ${e.message}`);
    } finally { setBusyId(null); }
  }

  if (error) return <DataState kind="error" reason={error} retry={() => setRetry((n) => n + 1)} />;
  if (users === null) return <DataState kind="loading" />;

  return <section className="section" data-testid="settings-users-table">
    <p className="meta">{t('settings.users_scope')}</p>
    <div className="data-table"><div className="data-table-body"><table>
      <thead><tr><th>{th('Người dùng')}</th><th>{t('settings.role_heading')}</th><th>{t('settings.department_heading')}</th></tr></thead>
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
