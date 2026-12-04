import assert from 'node:assert/strict';
import express, { Router } from 'express';
import { installAsyncSafetyNet } from '../../backend/src/lib/async-handler.js';

// Static route imports run before index.js installs the safety net. Mounting
// must protect their actual handlers, including routers omitted from old lists.
const early = Router();
const error = new Error('Synthetic asynchronous route failure');
early.get('/broken', async () => { throw error; });
const nested = Router();
nested.use('/nested', early);
installAsyncSafetyNet();
const app = express();
app.use('/early', nested);
let forwarded;
try {
  await early.stack[0].route.stack[0].handle({}, {}, (e) => { forwarded = e; });
} catch {
  // A rejected handler instead of next(error) is the original defect.
}
assert.equal(forwarded, error, 'mounting a pre-registered router must forward its rejected promise');
const late = Router();
late.get('/broken', async () => { throw error; });
app.use('/late', late);
forwarded = null;
await late.stack[0].route.stack[0].handle({}, {}, (e) => { forwarded = e; });
assert.equal(forwarded, error, 'routers registered after installation must also forward errors');
assert.ok(app._router.stack.some((layer) => layer.handle === nested), 'mounting preserves the router stack for recursive traversal');
console.log('PASS pre-imported, nested and future router errors reach Express next(error)');
