// SYNTHETIC ONLY, not a business calendar/norm or tenant record.
// A(2)->B(4)->D(3)->F(1) = 10 working days: [0,2],[2,6],[6,9],[9,10].
// A(2)->C(1)->E(2)->F(1) = 6 days. C/E each have 4 days total float.
// C +3: C[2,6], E[6,8], F[9,10]; uses 3 float, finish unchanged.
// B +3: B[2,9], D[9,12], F[12,13]; overall +3; department 10 ends 9->12.
// C +6: C[2,9], E[9,11], F[11,12]; critical path switches to A,C,E,F.
export const fixture=()=>({project_id:1001,anchor_date:'2026-01-05',
 calendar:{status:'APPROVED',working_weekdays:[1,2,3,4,5,6,7],holidays:[],source_tag:'USER_ENTERED',source_id:'SYNTHETIC-CALENDAR'},
 items:[{id:1,name:'A',duration_days:2,department_id:10},{id:2,name:'B slab',duration_days:4,department_id:10},{id:3,name:'C',duration_days:1,department_id:20},{id:4,name:'D',duration_days:3,department_id:10},{id:5,name:'E',duration_days:2,department_id:20},{id:6,name:'F',duration_days:1,department_id:30}],
 links:[[1,2],[1,3],[2,4],[3,5],[4,6],[5,6]].map(([predecessor_id,successor_id],i)=>({id:i+1,predecessor_id,successor_id,link_type:'FS',lag_days:0}))});
export const delay=(activity_id,duration_working_days)=>({delay_event:{activity_id,duration_working_days,reason:'SYNTHETIC rain delay'}});
