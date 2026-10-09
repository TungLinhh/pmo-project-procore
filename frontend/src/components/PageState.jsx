import{t,useLang}from'../i18n/index.js';
export function DataState({kind='empty',reason,retry,requestId}){useLang();return <div className="operation-state" role={kind==='error'?'alert':'status'} data-testid="page-state"><strong>{t(kind==='loading'?'g.loading':kind==='error'?'opsui.load_failed':'g.no_data')}</strong>{reason&&<p>{reason}</p>}{requestId&&<small>{t('opsui.request_id')}: {requestId}</small>}{retry&&<button className="btn btn-secondary" onClick={retry}>{t('opsui.retry')}</button>}</div>;}
export default DataState;
