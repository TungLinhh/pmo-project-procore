export function selectTest(file,{exact='',filter=''}={}){return exact?file===`${exact.replace(/\.mjs$/,'')}.mjs`:!filter||file.includes(filter);}
