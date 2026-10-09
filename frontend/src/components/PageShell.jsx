import { useLang } from '../i18n/index.js';

export default function PageShell({ title, description, actions, kpis, children, className = '' }) {
  useLang();
  return (
    <main className={`page-shell${className ? ` ${className}` : ''}`}>
      <header className="page-header">
        <div>
          <h1>{title}</h1>
          {description && <p className="meta">{description}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {kpis?.length > 0 && <section className="kpi-grid" aria-label={title}>{kpis}</section>}
      {children}
    </main>
  );
}
