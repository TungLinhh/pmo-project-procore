export function deploymentChecks(env=process.env){
 return [{check:'JWT_SECRET present and at least 32 characters',ok:typeof env.JWT_SECRET==='string'&&env.JWT_SECRET.length>=32},{check:'AI mock disabled',ok:env.AI_MOCK!=='1'},{check:'free-only routing enabled',ok:env.AI_FREE_ONLY!=='0'},{check:'OpenRouter key present or AI explicitly off',ok:env.AI_MODEL_OFF==='1'||Boolean(env.OPENROUTER_API_KEY?.trim())}];
}
export function assertDeploymentConfig(env=process.env){const failures=deploymentChecks(env).filter(r=>!r.ok);if(failures.length)throw Error('Unsafe deployment configuration: '+failures.map(r=>r.check).join('; '));}
