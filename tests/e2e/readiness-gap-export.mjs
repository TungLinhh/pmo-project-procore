import assert from 'node:assert/strict';
import {qualityGapRows,exportGapCsv} from '../../backend/src/lib/data-readiness/quality.js';
const rows=qualityGapRows({activities:[{id:1,work_item_id:null,item_type:null,plan_duration_days:1,weight:1,department_id:1,quantity:1,unit:'m3',trade:''}],headcounts:[]});
assert.equal(rows.length,1,'A missing trade/mapping must not disappear from export');
for(const field of ['trade','work_item_mapping','leaf_classification'])assert(rows[0].gaps.split('|').includes(field),field);
assert(exportGapCsv(rows).includes('source_work_item_id'),'Existing IDs must accompany the correction package');
console.log('PASS — missing trade, work-item mapping and classification exported');
