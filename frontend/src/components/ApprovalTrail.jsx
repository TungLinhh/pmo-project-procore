// ApprovalTrail — lịch sử một lần trình duyệt (engine dùng chung, Pha 8).
//
// Server trả `approval` kèm chi tiết bản ghi:
//   { status, current_level, total_levels, levels: [{ level, role, label }],
//     steps: [{ level, decision, comment, decided_at }] }
// Client không tự suy ra trạng thái: engine đã quyết cấp nào xong, cấp nào chờ.
import { t } from '../i18n/index.js';
import { formatApiDay } from '../utils/datetime.js';
import './ApprovalTrail.css';

const STEP_LABEL = {
  APPROVED: 'appr.approved',
  APPROVED_WITH_COMMENTS: 'appr.approved_comments',
  REJECTED: 'appr.rejected',
};

export default function ApprovalTrail({ approval, testId = 'approval-trail' }) {
  if (!approval) return null;
  const steps = Array.isArray(approval.steps) ? approval.steps : [];
  const total = Number(approval.total_levels) || 1;
  const levels = Array.isArray(approval.levels) && approval.levels.length
    ? approval.levels
    : Array.from({ length: total }, (_, i) => ({ level: i + 1, role: null }));
  const roleLabel = (role) => (role ? t(`settings.role.${String(role).toLowerCase()}`) : t('appr.any_role'));
  return (
    <div className="card approval-trail" data-testid={testId}>
      <h3>{t('appr.history')}</h3>
      <p className="meta">
        {t('appr.status')}: <b>{t(`data.status.${approval.status}`)}</b>
        {' · '}{t('appr.level')} {approval.current_level}/{total}
        {approval.with_comments ? ` · ${t('appr.approved_comments')}` : ''}
      </p>
      <ol className="approval-steps">
        {levels.map((lv) => {
          const step = steps.find((s) => Number(s.level) === Number(lv.level));
          const waiting = !step && approval.status === 'PENDING'
            && Number(lv.level) === Number(approval.current_level);
          const state = step ? String(step.decision).toLowerCase() : waiting ? 'waiting' : 'todo';
          return (
            <li key={lv.level} className={`approval-step is-${state}`}>
              <span className="approval-level">{t('appr.level')} {lv.level}</span>
              <span className="approval-role">{lv.label || roleLabel(lv.role)}</span>
              <span className="approval-result">
                {step
                  ? `${t(STEP_LABEL[step.decision] || 'appr.approved')}${step.comment ? ` — ${step.comment}` : ''}`
                  : waiting ? t('appr.waiting') : t('appr.not_reached')}
              </span>
              {step?.decided_at && <span className="approval-when">{formatApiDay(step.decided_at)}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
