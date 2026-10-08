import assert from 'node:assert/strict';
import {calculateMetrics} from '../../backend/src/lib/metrics/calculate.js';
const data={policy:{},schedule:[{id:1,work_item_id:1,progress_pct:.5,plan_duration_days:1}],workItems:[{id:1,item_type:'TASK'}],inputs:[{id:1,schedule_item_id:1,is_leaf:true,department_id:1,weight:1}],departments:[{id:1}],baselineItems:[],observations:[],links:[],holidays:[],plans:[],actuals:[],issues:[],shops:[],materials:[],contracts:[],payments:[],requests:[],changes:[]};
const options={projectId:1,asOf:new Date().toISOString(),since:'2026-01-01',visibleModules:['schedule']};
const full=calculateMetrics(data,options),summary=calculateMetrics(data,{...options,detailScope:'project'});
assert.equal(summary.activities.length,1);assert.equal(summary.activities[0].metrics.length,0,'summary must not calculate activity details');assert.equal(summary.departments[0].metrics.length,0);assert.deepEqual(summary.project,full.project);
const activity=calculateMetrics(data,{...options,detailScope:'activity:1'});assert.deepEqual(activity.activities[0],full.activities[0]);assert.equal(activity.departments[0].metrics.length,0);
console.log('PASS project-only and selected activity calculation preserve metric values');
