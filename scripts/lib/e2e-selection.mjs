export function selectTest(file,{exact='',filter=''}={}){return exact?file===`${exact.replace(/\.mjs$/,'')}.mjs`:!filter||file.includes(filter);}

export function demoExclusion(file,{demoOnly=false}={}) {
 return demoOnly && ['demo-walkthrough.mjs','step1-03-crosscheck.mjs','step1-04-msa-golden.mjs','step1-06-bte-dashboard.mjs'].includes(file)?'DEMO_ONLY: legacy suite requires private client source workbooks; guided browser scenario is tested separately':null;
}
