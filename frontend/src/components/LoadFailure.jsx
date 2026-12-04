import PageState from './PageState.jsx';
import { useLang } from '../i18n/index.js';
import ProjectPicker from './ProjectPicker.jsx';
export default function LoadFailure({ title, error, retry, project, onProjectChange }) {
  useLang();
  return <div>
    <div className="page-header"><h1>{title}</h1></div>
    {onProjectChange && <div className="filter-bar"><ProjectPicker value={project} onChange={onProjectChange} /></div>}
    <PageState kind="error" error={typeof error === 'object' ? error : undefined} reason={typeof error === 'string' ? error : undefined} retry={retry}/>
  </div>;
}
