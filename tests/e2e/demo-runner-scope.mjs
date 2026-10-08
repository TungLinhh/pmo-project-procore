import assert from 'node:assert/strict';import * as selection from '../../scripts/lib/e2e-selection.mjs';
assert.equal(typeof selection.demoExclusion,'function','Demo-only gate must explicitly exclude private source-file tests');
assert(selection.demoExclusion('demo-walkthrough.mjs',{demoOnly:true}));assert(selection.demoExclusion('step1-03-crosscheck.mjs',{demoOnly:true}));assert.equal(selection.demoExclusion('demo-guided.mjs',{demoOnly:true}),null);assert.equal(selection.demoExclusion('step1-03-crosscheck.mjs',{demoOnly:false}),null);console.log('PASS explicit demo-only input boundary');
