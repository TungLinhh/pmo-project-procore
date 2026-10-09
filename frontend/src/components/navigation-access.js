export const ROLE_HIDE = {  // CEO can inspect and decide, but does not enter master data or upload files.
  CEO: ['uploads', 'master-data'],
  PM: ['master-data', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  SITE: ['ops', 'payment', 'master-data', 'approval', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  TECHNICAL: ['ops', 'master-data', 'approval', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  PROCUREMENT: ['ops', 'approval', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  ACCOUNTING: ['ops', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  PMO: ['approval-chains', 'backups', 'data-security', 'ai-config'],
  DATA_ADMIN: ['progress', 'shop', 'manpower', 'issues', 'notifications', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
};

// T08: CEO KHÔNG phải role value — CEO là role='pmo' + is_ceo=1 (backend
// requireRole('ceo')/isPrivileged cũng chỉ nhận is_ceo hoặc role='admin').
// Mọi gate "CEO/Admin" phải dùng helper này, không so chuỗi 'ceo'.
export const isCeoAdmin = (user) =>
  Boolean(user && (user.is_ceo || String(user.role || '').toLowerCase() === 'admin'));

// Quyền quyết draft AI (gương backend ai-assistant.js):
// - approve mọi loại: chỉ CEO/Admin.
// - dismiss schedule_replan: chỉ CEO/Admin (tránh giết đề xuất timeline đang chờ).
// - dismiss loại khác: mọi member có quyền đọc.
export const canApproveDraft = (user) => isCeoAdmin(user);
export const canDismissDraft = (user, kind) => isCeoAdmin(user) || kind !== 'schedule_replan';
