import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryDue,sameUniverse} from '../src/mkd-paper-dispatch.mjs';
const now=Date.parse('2026-12-14T12:00:00Z');
const startedAt='2026-12-14T11:00:00Z';
const details={sessionValidation:{checkedInstruments:1,sessionByMic:{XMAD:'2026-12-11'}},
 paperDispatch:{attempt:1,startedAt}};
const scan={details,status:'SUCCESS',scanned_count:1,expected_count:1};
test('only a new, complete, explicitly dispatched scan can recover an absent cycle',()=>{
 assert.equal(recoveryDue(scan,now),true);
 assert.equal(recoveryDue(scan,now-1),false);
 for(const patch of [{status:'FAILED'},{expected_count:0},{scanned_count:0},
  {details:{...details,paperDispatch:null}},{details:{...details,sessionValidation:null}},
  {details:{...details,paperDispatch:{attempt:3,startedAt}}}])
  assert.equal(recoveryDue({...scan,...patch},now),false);
});
test('recovery requires exactly the persisted symbols and currencies',()=>{
 const rows=[{symbol:'ONE',currency:'EUR'},{symbol:'TWO',currency:'USD'}];
 assert.equal(sameUniverse([...rows].reverse(),rows),true);
 for(const list of [[],rows.slice(1),[rows[0],rows[0]],[rows[0],{symbol:'TWO',currency:'EUR'}]])
  assert.equal(sameUniverse(list,rows),false);
});
