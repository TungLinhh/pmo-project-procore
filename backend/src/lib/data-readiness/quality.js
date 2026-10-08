const fail=message=>Object.assign(new Error(message),{status:422});
export function qualityGapRows({activities,headcounts}){
 return [...activities.map(a=>({record_type:'activity',record_id:a.id,activity_code:a.activity_code||'',source_work_item_id:a.work_item_id??null,source_item_type:a.item_type||'',duration:a.plan_duration_days??null,weight:a.weight??null,department:a.department_code||'',quantity:a.quantity??null,unit:a.unit||'',trade:a.trade||'',headcount:null,editable:true,gaps:[!(a.plan_duration_days>0)&&'duration',!(a.weight>0)&&'weight',!a.department_id&&'department',a.quantity==null&&'quantity',!a.unit&&'unit',!String(a.trade||'').trim()&&'trade',Object.hasOwn(a,'work_item_id')&&a.work_item_id==null&&'work_item_mapping',Object.hasOwn(a,'item_type')&&!['TASK','GROUP'].includes(a.item_type)&&typeof a.is_leaf!=='boolean'&&'leaf_classification'].filter(Boolean).join('|')})).filter(a=>a.gaps),...headcounts.filter(r=>r.headcount==null).map(r=>({record_type:'daily_manpower',record_id:r.id,headcount:null,editable:false,gaps:'NULL_HEADCOUNT_UNAVAILABLE_NO_IMPUTATION'}))];
}
export function parseQualityRows(rows){
 if(rows.length>5000)throw fail('Maximum 5000 rows');const seen=new Set();
 return rows.filter(row=>Object.values(row).some(v=>String(v??'').trim())).map(row=>{
 if(row.record_type!=='activity')throw fail('NULL headcount records are read-only; remove attendance rows before import');
 const id=Number(row.record_id);if(!Number.isSafeInteger(id)||id<=0||seen.has(id))throw fail('Invalid or duplicate activity id');seen.add(id);
 const result={record_type:'activity',record_id:id,errors:[]};
 for(const key of ['duration','weight','quantity']){const value=String(row[key]??'').trim();if(!value)continue;if(!/^\d+(\.\d+)?$/.test(value))throw fail(`Invalid number: ${key}`);const n=Number(value);if(!Number.isFinite(n)||(key==='quantity'?n<0:n<=0)||key==='duration'&&!Number.isInteger(n))throw fail(`Invalid number: ${key}`);result[key]=n;}
 for(const key of ['department','unit','trade']){const value=String(row[key]??'').trim();if(value){if(value.length>200)throw fail('Value too long');result[key]=value;}}
 if(!['duration','weight','quantity','department','unit','trade'].some(k=>result[k]!=null))throw fail('No explicit corrections');return result;
 });
}
export function exportGapCsv(rows){
 const columns=['record_type','record_id','activity_code','duration','weight','department','quantity','unit','trade','headcount','editable','gaps','source_work_item_id','source_item_type'];
 const quote=value=>{let text=String(value??'');if(/^[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};return columns.join(',')+'\n'+rows.map(row=>columns.map(k=>quote(row[k])).join(',')).join('\n')+'\n';
}
