// Exercise actual raw clients and subprocesses with a valid parent target.
import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { apiBase } from '../tools/env.mjs';
const probes=[
 ['raw pg on operational port', `const pg=require('pg');new pg.Client({host:'127.0.0.1',port:Number(process.env.PROBE_PORT),database:'postgres'}).connect();`,{PROBE_PORT:'5433'}],
 ['raw pg with operational database on private cluster', `const pg=require('pg');new pg.Client({...JSON.parse(process.env.PROBE_CONFIG),database:'pmo'}).connect();`,{PROBE_CONFIG:JSON.stringify({host:process.env.PGHOST,port:Number(process.env.PGPORT),user:process.env.PGUSER})}],
 ['HTTP operational port', `require('node:net').connect({host:'127.0.0.1',port:Number(process.env.PROBE_PORT)});`,{PROBE_PORT:'3000'}],
 ['operational service mutation', `require('node:child_process').spawnSync('systemctl',['--user',process.env.PROBE_ACTION,process.env.PROBE_SERVICE]);`,{PROBE_ACTION:'stop',PROBE_SERVICE:'pmo-api.service'}],
 ['psql operational target', `require('node:child_process').spawnSync('psql',['-p',process.env.PROBE_PORT,'-d','postgres']);`,{PROBE_PORT:'5433'}],
];
for(const [name,code,extra] of probes){
 const r=spawnSync(process.execPath,['-e',code],{env:{...process.env,...extra},encoding:'utf8',timeout:5000});
 assert.notEqual(r.status,0,name);assert.match(r.stderr,/FORBIDDEN_TEST_IO|Test I\/O refused/,name);
 console.log(`PASS ${name} rejected before connection`);
}
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
try{await db.connect();assert.equal((await db.query('SELECT current_database() db')).rows[0].db,process.env.PGDATABASE);}finally{await db.end();}
assert.equal((await fetch(`${apiBase()}/api/ready`)).status,200);
console.log('PASS private SQL and HTTP remain usable');
