// Import this before modules that can open a DB, send HTTP, or spawn children.
import { resolveTestTarget } from './test-target.mjs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
resolveTestTarget(process.env);
const boundary=fileURLToPath(new URL('./test-io-boundary.cjs',import.meta.url));
createRequire(import.meta.url)(boundary);
if(!String(process.env.NODE_OPTIONS || '').includes(boundary))process.env.NODE_OPTIONS=`${process.env.NODE_OPTIONS || ''} --require=${boundary}`.trim();
