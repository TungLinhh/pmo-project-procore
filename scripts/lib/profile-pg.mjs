// Opt-in scratch profiling only. SQL text and elapsed time, never bound values.
import pg from 'pg';import {appendFileSync} from 'node:fs';
if(!/^pmo_profile_/.test(new URL(process.env.DATABASE_URL).pathname.slice(1)))throw Error('Profiling requires scratch DB');
const original=pg.Client.prototype.query;
pg.Client.prototype.query=function(...args){const start=performance.now();const result=original.apply(this,args);const sql=typeof args[0]==='string'?args[0]:args[0]?.text;
 if(result?.then)return result.then(r=>{if(sql?.trim().startsWith('SELECT'))appendFileSync(process.env.PMO_PROFILE_FILE,JSON.stringify({sql,ms:performance.now()-start,rows:r.rowCount})+'\n');return r;});return result;};
