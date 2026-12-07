export function selectTest(file,{exact='',filter=''}={}){
 const names=(Array.isArray(exact)?exact:typeof exact==='string'?exact.split(','):[]).map(name=>name.trim()).filter(Boolean);
 return names.length?names.some(name=>file===`${name.replace(/\.mjs$/,'')}.mjs`):!filter||file.includes(filter);
}

export function demoExclusion(file,{demoOnly=false}={}) {
 // These two tests check their prerequisites at runtime and explain a skip.
 // Do not hide them before they can inspect an explicitly supplied dataset.
 if (['demo-walkthrough.mjs', 'p5-golden.mjs'].includes(file)) return null;
 return demoOnly && ['step1-03-crosscheck.mjs','step1-04-msa-golden.mjs'].includes(file)?'DEMO_ONLY: legacy suite requires private client source workbooks':null;
}
