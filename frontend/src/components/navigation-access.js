export const ROLE_HIDE = {
  // CEO can inspect and decide, but does not enter master data or upload files.
  CEO: ['uploads', 'master-data'],
  PM: ['master-data', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  SITE: ['ops', 'payment', 'master-data', 'approval', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  TECHNICAL: ['ops', 'master-data', 'approval', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  PROCUREMENT: ['ops', 'approval', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  ACCOUNTING: ['ops', 'audit', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
  PMO: ['approval-chains', 'backups', 'data-security', 'ai-config'],
  DATA_ADMIN: ['progress', 'shop', 'manpower', 'issues', 'notifications', 'backups', 'data-security', 'health-config', 'ai-config', 'approval-chains'],
};
