export const SETTINGS_PAGES = [
  { path: 'ai-models', labelKey: 'settings.ai_models', titleKey: 'settings.ai_models', descriptionKey: 'settings.ai_models_desc', old: 'ai-config', hideCode: 'ai-config', feature: 'ai-assistant' },
  { path: 'work-calendar', labelKey: 'settings.calendar', titleKey: 'settings.calendar', descriptionKey: 'settings.calendar_desc', old: 'health-config', hideCode: 'health-config' },
  { path: 'productivity', labelKey: 'settings.productivity', titleKey: 'settings.productivity', descriptionKey: 'settings.productivity_desc' },
  { path: 'approval-rules', labelKey: 'settings.approval_rules', titleKey: 'settings.approval_rules', descriptionKey: 'settings.approval_rules_desc', old: 'approval-chains', hideCode: 'approval-chains' },
  { path: 'users', labelKey: 'settings.users', titleKey: 'settings.users', descriptionKey: 'settings.users_desc', roles: ['ADMIN', 'CEO'] },
  { path: 'catalogs', labelKey: 'settings.catalogs', titleKey: 'settings.catalogs', descriptionKey: 'settings.catalogs_desc', old: 'master-data', hideCode: 'master-data' },
  { path: 'notifications', labelKey: 'settings.notifications', titleKey: 'settings.notifications', descriptionKey: 'settings.notifications_desc', old: 'notifications', hideCode: 'notifications' },
  { path: 'audit', labelKey: 'settings.audit', titleKey: 'settings.audit', descriptionKey: 'settings.audit_desc', old: 'audit', hideCode: 'audit', feature: 'audit-export' },
  { path: 'system', labelKey: 'settings.system', titleKey: 'settings.system', descriptionKey: 'settings.system_desc' },
  { path: 'system/security', labelKey: 'settings.security', titleKey: 'settings.security', descriptionKey: 'settings.security_desc' , old: 'security' },
  { path: 'system/backups', labelKey: 'settings.backups', titleKey: 'settings.backups', descriptionKey: 'settings.backups_desc', old: 'backups', hideCode: 'backups', roles: ['ADMIN', 'CEO'] },
  { path: 'system/operations', labelKey: 'settings.operations', titleKey: 'settings.operations', descriptionKey: 'settings.operations_desc', old: 'ops', hideCode: 'ops', roles: ['ADMIN', 'CEO'] },
  { path: 'system/privacy', labelKey: 'settings.privacy', titleKey: 'settings.privacy', descriptionKey: 'settings.privacy_desc', old: 'data-security', hideCode: 'data-security', roles: ['ADMIN', 'CEO'] },
  { path: 'system/legal-templates', labelKey: 'settings.legal_templates', titleKey: 'settings.legal_templates', descriptionKey: 'settings.legal_templates_desc', old: 'legal-templates', roles: ['ADMIN', 'CEO'] },
  { path: 'catalogs/edit', labelKey: 'settings.catalog_edit', titleKey: 'settings.catalog_edit', descriptionKey: 'settings.catalog_edit_desc', hideCode: 'master-data' },
];

export const SETTINGS_PRIMARY_PATHS = [
  'ai-models', 'work-calendar', 'productivity', 'approval-rules', 'users',
  'catalogs', 'notifications', 'audit', 'system',
];

export const SETTINGS_LEGACY_PATHS = {
  'ai-config': 'ai-models',
  'health-config': 'work-calendar',
  'approval-chains': 'approval-rules',
  'master-data': 'catalogs',
  'master-data/edit': 'catalogs/edit',
  notifications: 'notifications',
  audit: 'audit',
  ops: 'system/operations',
  security: 'system/security',
  'data-security': 'system/privacy',
  'legal-templates': 'system/legal-templates',
  backups: 'system/backups',
};

export function settingsPageForPath(pathname) {
  const path = pathname.replace(/^\/hq\/settings\/?/, '').replace(/\/+$/, '');
  return SETTINGS_PAGES.find((page) => page.path === path) || null;
}
