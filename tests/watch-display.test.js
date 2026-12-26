import test from 'node:test';
import assert from 'node:assert/strict';
import {watchDisplay} from '../src/watch-display.mjs';
function fixture() {
  const positions = ['A','B'].map(symbol=>({symbol,quoteDate:'2026-12-18',stop:9,qty:2}));
  const marks = positions.map(p=>({...p, ledgerDay:p.quoteDate, day:'2026-12-24', expected:'2026-12-24',
    close:10, value:20, freshness:'CURRENT_EOD',quality:'staged_unverified',provider:'yahoo',
    risk:'NO_DAILY_BREACH', gaps:[]}));
  return [{positions,cash:100,equity:145},{positions:marks,ledgerEquity:145,indicativeEUR:140,
    executionAuthorized:false,certified:false}];
}
test('distinct ledger and indicative values',()=>{
  const [a,r]=fixture();
  const display=watchDisplay(a,r);
  assert.equal(display.indicativeEUR,140);
  assert.equal(a.equity,145);
  assert.match(display.lines[0],/2026-12-24.*staged_unverified.*stop 9 €.*aucun franchissement/);
});
test('mixed sessions or stale observations suppress the total',()=>{
  const [a,r]=fixture();
  r.positions[0].day=r.positions[0].expected='2026-12-23';
  assert.equal(watchDisplay(a,r).indicativeEUR,null);
  r.positions[0].day='2026-12-24';
  r.positions[0].freshness='STALE';
  assert.match(watchDisplay(a,r).lines[0],/inconnu/);
  assert.equal(watchDisplay(a,r).indicativeEUR,null);
});
test('preserve reviews and reject stop drift',()=>{
  const [a,r]=fixture();
  Object.assign(r.positions[0],{risk:'REVIEW',alerts:['2026-12-22']});
  assert.match(watchDisplay(a,r).lines[0],/examiner le 2026-12-22/);
  a.positions[0].stop=8;
  assert.throws(()=>watchDisplay(a,r));
});
