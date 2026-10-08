// Expected delivery is a forecast, not a construction need date.
export function pillarReadiness({shops,materials,asDate}){
 const backlog=shops.filter(row=>['SUBMITTED','REVIEW','REJECTED'].includes(row.status)&&!row.approval_date);
 const ages=backlog.map(row=>{const date=row.actual_submit_date instanceof Date?`${row.actual_submit_date.getFullYear()}-${String(row.actual_submit_date.getMonth()+1).padStart(2,'0')}-${String(row.actual_submit_date.getDate()).padStart(2,'0')}`:String(row.actual_submit_date||'').slice(0,10);const n=(Date.parse(asDate)-Date.parse(date))/86400000;return /^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(n)&&n>=0?Math.floor(n):null;});
 return{shop_max_age_days:ages.length&&ages.every(n=>n!=null)?Math.max(...ages):null,shop_reason:ages.length?'Actual submission date missing or invalid for backlog items':'No backlog items to age',material_delivery_vs_need_days:null,material_reason:materials.length?'No explicit material need date is recorded; expected delivery is not a need date':'No material records or explicit need date'};
}
