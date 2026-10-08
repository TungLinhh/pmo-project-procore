import { t, useLang } from '../i18n/index.js';
import ProjectPicker from './ProjectPicker.jsx';
export default function LoadFailure({ title, error, retry, project, onProjectChange }) {
  useLang();
  return <div>
    <div className="page-header"><h1>{title}</h1></div>
    {onProjectChange && <div className="filter-bar"><ProjectPicker value={project} onChange={onProjectChange} /></div>}
    <div className="operation-state" role="alert"><h3>{t('opsui.load_failed')}</h3><p>{error}</p>
      <button className="btn btn-secondary" onClick={retry}>{t('opsui.retry')}</button>
    </div>
  </div>;
}
