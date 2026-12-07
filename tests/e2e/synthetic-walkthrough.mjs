import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { runUploadWalkthrough } from './support/upload-walkthrough.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { scratch } from './support/scratch.mjs';
const output = process.argv.find(arg=>arg.startsWith('--output='))?.slice(9) || 'artifacts/synthetic-walkthrough';
mkdirSync(output,{recursive:true});
const work=mkdtempSync(join(tmpdir(),'pmo-synthetic-walk-'));
const s=await scratch({port:3731,prefix:'synthetic_walkthrough'});

try {
  await s.db.query("UPDATE tenants SET plan='enterprise' WHERE id=1");
  const pid=(await s.db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,'SYNTHETIC-WALK','Synthetic walkthrough') RETURNING id")).rows[0].id;
  const day=n=>new Date(2026,11,n);
  const shop=[
    ['SHOPDRAWING SUBMISSION FOR APPROVAL'],
    [null,null,null,null,'STT','Mã Hiệu','Tên bản vẽ','% HT',null,'Lần 1',null,null,null,'Lần 2','Ngày phê duyệt','Ghi chú'],
    [null,null,null,null,null,null,null,null,null,'Dự kiến','Thực tế','Phản hồi',null,'Dự kiến'],
    [null,null,null,null,null,null,null,null,null,null,null,'BQL','Ngày'],
    [1,null,null,null,null,'SYN-SHD-001','Synthetic drawing A',0.5,null,day(1),day(2),null,null,null,null,'Synthetic only'],
    [2,null,null,null,null,'SYN-SHD-002','Synthetic drawing B',0,null,day(3)],
  ];
  const schedule=[
    ['TỔNG TIẾN ĐỘ THI CÔNG/GENERAL SCHEDULE'],
    [null,null,null,'Stt/No','Công việc thi công/Work','% Hoàn thành','Tình trạng','Ngày bắt đầu',null,'Ngày kết thúc',null,'Số ngày'],
    [null,null,null,null,null,null,null,'KH','TT','KH','TT'],
    [null,null,null,1,'Synthetic work A',0.25,'NO',day(1),null,day(10),null,10],
    [null,null,null,2,'Synthetic work B',1,'YES',day(1),day(1),day(5),day(5),5],
  ];
  for(const [name,grid] of [['shop',shop],['schedule',schedule]]) {
    const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(grid),name==='shop'?'SHOP SYN':'SYN-CSP-GEN');
    writeFileSync(join(work,name+'.xlsx'),XLSX.write(book,{type:'buffer',bookType:'xlsx'}));
  }
  const relativePaths=['SYNTHETIC-WALK/TIẾN ĐỘ SHOP/Shop SYN.xlsx','SYNTHETIC-WALK/TIẾN ĐỘ THI CÔNG/TĐ SYN.xlsx'];
  const archive=join(work,'synthetic.zip');
  execFileSync('python3',['-c',"import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED) as z:\n z.write(sys.argv[2],sys.argv[4])\n z.write(sys.argv[3],sys.argv[5])",archive,join(work,'shop.xlsx'),join(work,'schedule.xlsx'),...relativePaths]);
  await s.start({AI_MODEL_OFF:'1',AI_JOB_WORKER_DISABLED:'1'});
  const walk=await runUploadWalkthrough({base:s.base,db:s.db,projectId:pid,zipFile:archive,
    files:relativePaths.map((relativePath,index)=>({relativePath,docType:index===0?'shop_drawing':'construction_schedule',expectedRows:2})),output});
  const drawings=(await s.db.query('SELECT drawing_code,planned_submit_date::text AS plan,progress_pct FROM shop_drawings WHERE project_id=$1 ORDER BY drawing_code',[pid])).rows;
  assert.equal(drawings.length,2);assert.equal(drawings[0].drawing_code,'SYN-SHD-001');assert.equal(drawings[0].plan,'2026-12-01');assert.equal(Number(drawings[0].progress_pct),0.5);
  const items=(await s.db.query('SELECT name_vi,plan_start_date::text AS start,plan_end_date::text AS finish,progress_pct FROM construction_schedule_items WHERE project_id=$1 ORDER BY ordinal',[pid])).rows;
  assert.equal(items.length,2);assert.equal(items[0].name_vi,'Synthetic work A');assert.equal(items[0].start,'2026-12-01');assert.equal(items[0].finish,'2026-12-10');assert.equal(Number(items[0].progress_pct),0.25);
  const receipt={status:'PASS',scope:'SYNTHETIC_SCRATCH_ONLY',historical_private_workbooks_verified:false,...walk,checks:[...walk.checks,'PostgreSQL exact row, value and date oracles'],project_id:pid,drawings,items};
  writeFileSync(join(output,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log('PASS: synthetic UI upload, classification, configure, preview, commit, database values and seven routes');
} finally {await s.close();rmSync(work,{recursive:true,force:true});}
