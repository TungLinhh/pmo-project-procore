export function selectTest(file,{exact='',filter=''}={}){
 const names=(Array.isArray(exact)?exact:typeof exact==='string'?exact.split(','):[]).map(name=>name.trim()).filter(Boolean);
 return names.length?names.some(name=>file===`${name.replace(/\.mjs$/,'')}.mjs`):!filter||file.includes(filter);
}

export function demoExclusion(file,{demoOnly=false}={}) {
 // `demo-walkthrough.mjs` reads a private client workbook that is not in the
 // repo; without it the file throws at import time. Exclude it always, not
 // only under DEMO_ONLY, so a clean checkout can run the suite.
 if (file === 'demo-walkthrough.mjs') return 'DEMO_DATA: requires a private workbook that is not in the repository';
 if(demoOnly && file==='p5-golden.mjs')return 'DEMO_ONLY: private full-client golden snapshot (6 AR contracts, 72 AR lines, LVK/MCR projects) is not in the committed demo seed; assertions preserved';
 return demoOnly && ['step1-03-crosscheck.mjs','step1-04-msa-golden.mjs'].includes(file)?'DEMO_ONLY: legacy suite requires private client source workbooks':null;
}
