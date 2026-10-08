// User-approved free candidates. Catalog/pricing validation remains mandatory at call time.
export const PREFERRED_FREE_MODELS=Object.freeze(['thinkingmachines/inkling-small:free','inclusionai/ling-3.0-flash-sante:free','dots-studio/dots-3-note-preview:free','liquid/lfm-2.5-2.6b:free']);
export function preferFreeModels(rows,models=PREFERRED_FREE_MODELS){
 const route=rows.find(row=>row.provider==='openrouter');
 if(!route)return rows;
 const preferred=models.filter(id=>id.endsWith(':free')).map(model=>({...route,model}));
 return [...preferred,...rows.filter(row=>row.provider!=='openrouter'||!models.includes(row.model))];
}
