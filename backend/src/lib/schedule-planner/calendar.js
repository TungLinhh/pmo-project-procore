import {addWorkingDays} from '../cpm.js';
// ISO business dates only. Date instants are normalized by the source adapter.
export function isoDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new TypeError('A valid ISO YYYY-MM-DD date is required');
 return value;
}
export const calendarDays=(a,b)=>(Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000;
/** Exclusive end boundaries, matching computeCpm ES/EF; no guessed inclusive duration. */
export function plannerCalendar(input,anchor){
 isoDate(anchor);
 const approved=input?.status==='APPROVED';
 if(approved&&(!Array.isArray(input.working_weekdays)||!input.working_weekdays.length||input.working_weekdays.some(d=>!Number.isInteger(d)||d<1||d>7)||!Array.isArray(input.holidays)||!input.source_id||!['RECORDED','USER_ENTERED'].includes(input.source_tag)))throw new TypeError('Approved calendar needs weekdays, holidays, source_id and recorded/user-entered provenance');
 const weekdays=new Set(approved?input.working_weekdays:[1,2,3,4,5,6,7]);
 const holidays=new Set(approved?input.holidays.map(isoDate):[]);
 const working=d=>weekdays.has(new Date(d+'T00:00:00Z').getUTCDay()||7)&&!holidays.has(d);
 const next=d=>addWorkingDays(d,1,[]);
 const snap=d=>{let count=0;while(!working(d)){if(++count>36600)throw new RangeError('Calendar exceeds supported 100-year horizon');d=next(d);}return d;};
 const dates=[snap(anchor)];
 const dateAt=index=>{if(!Number.isInteger(index)||index<0||index>36600)throw new RangeError('Working-day index exceeds supported horizon');while(dates.length<=index){const date=snap(next(dates.at(-1)));if(calendarDays(anchor,date)>36600)throw new RangeError('Calendar exceeds supported 100-year horizon');dates.push(date);}return dates[index];};
 const indexOf=date=>{isoDate(date);if(date<dates[0])return null;let i=0;while(dateAt(i)<date)i++;return i;};
 return {dateAt,indexOf,metadata:{status:approved?'APPROVED':'ASSUMED',provenance:approved?input.source_tag:'ASSUMED',source_id:approved?input.source_id:null,working_weekdays:[...weekdays],holidays:[...holidays],end_convention:'EXCLUSIVE_WORKING_DAY_BOUNDARY'},assumptions:approved?[]:['Approved calendar missing: ASSUMED every calendar day is a working day, with no inferred holidays']};
}
