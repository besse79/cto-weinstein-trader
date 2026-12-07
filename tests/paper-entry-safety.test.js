import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const route=readFileSync(new URL('../app/api/paper-entry/route.ts',import.meta.url),'utf8');

test('MKD research-only PAPER entry guard runs before screening or ledger writes',()=>{
 const guard=route.indexOf("if(process.env.MKD_READ_ONLY_ENABLED==='true')");
 const screening=route.indexOf('const state=await computeCandidates()');
 const ledger=route.indexOf('const result=await order(internal)');
 assert.ok(guard>=0&&screening>guard&&ledger>screening);
 assert.match(route,/executionAuthorized:false/);
 assert.match(route,/MKD_RESEARCH_ONLY_LOCAL_DATA_NOT_VERIFIED/);
 assert.match(route,/{status:409}/);
});
