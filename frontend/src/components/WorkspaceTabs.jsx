import { NavLink } from 'react-router-dom';
import { t, useLang } from '../i18n/index.js';

export default function WorkspaceTabs({ tabs, className = '', onTabChange }) {
  useLang();
  return (
    <nav className={`workspace-tabs${className ? ` ${className}` : ''}`} aria-label={t('workspace.tabs')} data-testid="workspace-tabs">
      {tabs.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end} data-testid={tab.testId} onClick={() => onTabChange?.(tab)}>
          {tab.icon && <tab.icon size={16} aria-hidden="true" />}
          <span>{tab.label}</span>
          {tab.count != null && <small className="badge">{tab.count > 99 ? '99+' : tab.count}</small>}
        </NavLink>
      ))}
    </nav>
  );
}
