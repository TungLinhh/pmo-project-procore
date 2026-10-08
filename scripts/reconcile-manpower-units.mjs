#!/usr/bin/env node
// Read-only snapshot/report. Never writes or converts legacy business records.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import pg from 'pg';
import { buildDatabaseUrl } from '../backend/src/db/index.js';
import { reconciliationReport } from '../backend/src/lib/manpower-units.js';
const arg = key => process.argv.find(x=>x.startsWith(`--${key}=`))?.split('=').slice(1).join('=');
const output = arg('output');
const input = arg('input');
let snapshot;
if (input) snapshot=JSON.parse(readFileSync(input,'utf8'));
else {
 const tenant=Number(arg('tenant'));if(!Number.isInteger(tenant)||tenant<=0) throw Error('--tenant=<id> required');
 const db=new pg.Client({connectionString:buildDatabaseUrl()});await db.connect();
 try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const plans=(await db.query(`SELECT m.id,m.project_id,m.kind,m.planned_headcount,
    to_jsonb(m)->>'planned_unit' AS planned_unit,to_jsonb(m)->>'working_days' AS working_days
    FROM manpower_plans m JOIN projects p ON p.id=m.project_id WHERE p.tenant_id=$1 ORDER BY m.id`,[tenant])).rows;
  const actuals=(await db.query(`SELECT dm.id,dr.project_id,dr.report_date::text AS report_date,dm.kind,dm.role_name_vi,dm.role_code,dm.headcount
    FROM daily_manpower dm JOIN daily_reports dr ON dr.id=dm.daily_report_id JOIN projects p ON p.id=dr.project_id
    WHERE p.tenant_id=$1 ORDER BY dm.id`,[tenant])).rows;
  snapshot={captured_at:new Date().toISOString(),tenant_id:tenant,source:'read-only legacy database snapshot',plans,actuals};
  await db.query('ROLLBACK');
 }finally{await db.end();}
 if(arg('snapshot')){mkdirSync(dirname(arg('snapshot')),{recursive:true});writeFileSync(arg('snapshot'),JSON.stringify(snapshot,null,2));}
}
const report={captured_at:snapshot.captured_at,tenant_id:snapshot.tenant_id,source:snapshot.source,
 ...reconciliationReport(snapshot.plans,snapshot.actuals),
 policy:'No positive legacy plan without explicit unit/calendar is converted. Actual daily attendance is convertible only when date, quantity, kind and trade are valid and project/date/trade/kind is unique. Average uses observed report days, not an assumed working calendar.'};
if(output){mkdirSync(dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(report,null,2));}
console.log(JSON.stringify({source:report.source,captured_at:report.captured_at,total:report.total,counts:report.counts},null,2));
