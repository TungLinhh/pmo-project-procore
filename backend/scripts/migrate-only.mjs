// Apply checksum-tracked migrations atomically, without demo seeds/password resets.
import {fileURLToPath} from 'node:url';
import {getOwnerPool,closeDb} from '../src/db/index.js';
import {runMigrations} from '../src/db/migrate.js';
const client=await getOwnerPool().connect();
const adapter={
 exec:sql=>client.query(sql),
 prepare(sql){
  let index=0;const statement=sql.replace(/\?/g,()=>`$${++index}`);
  return {
   allAsync:async(...args)=>(await client.query(statement,args)).rows,
   getAsync:async(...args)=>(await client.query(statement,args)).rows[0],
   runAsync:(...args)=>client.query(statement,args),
  };
 },
};
try{
 await client.query('BEGIN');
 await client.query("SELECT pg_advisory_xact_lock(70103,0)");
 const result=await runMigrations(adapter,fileURLToPath(new URL('../drizzle/',import.meta.url)));
 await client.query('COMMIT');console.log(JSON.stringify(result));
}catch(e){await client.query('ROLLBACK');console.error(e.message);process.exitCode=1;}
finally{client.release();await closeDb();}
