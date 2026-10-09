export function selectTest(file,{exact='',filter=''}={}){
 const names=(Array.isArray(exact)?exact:typeof exact==='string'?exact.split(','):[]).map(name=>name.trim()).filter(Boolean);
 return names.length?names.some(name=>file===`${name.replace(/\.mjs$/,'')}.mjs`):!filter||file.includes(filter);
}

export function demoExclusion(file,{demoOnly=false}={}) {
 if(demoOnly && file==='p5-golden.mjs')return 'DEMO_ONLY: private full-client golden snapshot (6 AR contracts, 72 AR lines, LVK/MCR projects) is not in the committed demo seed; assertions preserved';
 return demoOnly && ['demo-walkthrough.mjs','step1-03-crosscheck.mjs','step1-04-msa-golden.mjs','step1-06-bte-dashboard.mjs'].includes(file)?'DEMO_ONLY: legacy suite requires private client source workbooks; guided browser scenario is tested separately':null;
}
