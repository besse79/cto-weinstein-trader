import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPaperDataSourceGate,screenPaperCandidates} from '../src/paper-candidates.mjs';

const friday='2026-11-13',monday='2026-11-16';
const make=(symbol='AC.PA',options={})=>({
 id:1,symbol,name:'Fixture',currency:'EUR',signal:'PHASE2_BREAKOUT',
 eligible:true,asOf:friday,last:{day:friday,close:100},
 supportCandidate:98,relativeStrength:7,volumeRatio:1.7,...options
});
const account={initial:500,cash:500,equity:500,positions:[]};
const scan=results=>({results});
const run=(results,other={})=>screenPaperCandidates(scan(results),account,
 {asOf:monday,benchmarkDay:friday,...other});
test('Monday: accepts only completed previous week stage 2, sizes whole shares',()=>{
 const r=run([make()]);
 assert.equal(r.eligibleCount,1);
 assert.equal(r.candidates[0].quantity,1);
 assert.equal(r.orderWindowOpen,true);
 assert.equal(r.candidates[0].orderAllowed,true);
 assert.ok(Math.abs(r.candidates[0].maxPlannedLoss-3.098)<1e-10);
 assert.equal(r.signalWeekExpected,'2026-11-09');
 assert.equal(r.candidates[0].quoteDay,friday);
 assert.equal(r.candidates[0].quotePrice,100);
});
test('no confirmed breakout, no paper order even for a strong phase-one watch',()=>{
 const r=run([make('AC.PA',{signal:'PHASE1_LATE',eligible:false})]);
 assert.equal(r.eligibleCount,0);
 assert.ok(r.candidates[0].reasons.includes('NO_CONFIRMED_BREAKOUT'));
});
test('historic signal cannot be bought later, despite eligible flag',()=>{
 const r=run([make('AC.PA',{asOf:'2026-11-06'})]);
 assert.equal(r.eligibleCount,0);
 assert.ok(r.candidates[0].reasons.includes('SIGNAL_NOT_PREVIOUS_WEEK'));
});
test('stale quote or benchmark blocks ALL orders',()=>{
 const a=run([make('AC.PA',{last:{day:'2026-11-09',close:100}})]);
 assert.equal(a.eligibleCount,0);
 assert.ok(a.candidates[0].reasons.includes('QUOTE_STALE'));
 const b=run([make()],{benchmarkDay:'2026-11-09'});
 assert.equal(b.eligibleCount,0);
 assert.ok(b.candidates[0].reasons.includes('BENCHMARK_STALE'));
});
test('no buys on held position or full portfolio',()=>{
 const held=screenPaperCandidates(scan([make()]),{
  ...account,positions:[{symbol:'AC.PA'}]},
  {asOf:monday,benchmarkDay:friday});
 assert.equal(held.eligibleCount,0);
 assert.ok(held.candidates[0].reasons.includes('ALREADY_HELD'));
 const full=screenPaperCandidates(scan([make()]),{
  ...account,positions:[{symbol:'A'},{symbol:'B'},{symbol:'C'},{symbol:'D'}]},
  {asOf:monday,benchmarkDay:friday});
 assert.equal(full.eligibleCount,0);
 assert.ok(full.candidates[0].reasons.includes('MAX_POSITIONS'));
});
test('no fractional trades or cash overspend; USD blocked',()=>{
 const r=run([make('EXP.PA',{last:{day:friday,close:250},supportCandidate:248}),
  make('SPY',{currency:'USD'})]);
 assert.equal(r.eligibleCount,0);
 assert.ok(r.candidates.every(c=>!c.eligible));
});
test('invalid screening arguments fail closed',()=>{
 assert.throws(()=>run([make()],{asOf:'bad'}),/Invalid/);
 assert.throws(()=>screenPaperCandidates(scan([make()]),{cash:NaN,positions:[]},
  {asOf:monday,benchmarkDay:friday}),/Invalid/);
});

test('Monday cannot purchase a breakout formed from partial prior-week Thursday candles',()=>{
 const incomplete=run([make('AC.PA',{last:{day:'2026-11-12',close:100}})],
  {benchmarkDay:'2026-11-12'});
 assert.equal(incomplete.eligibleCount,0);
 assert.ok(incomplete.candidates[0].reasons.includes('PREVIOUS_WEEK_QUOTE_INCOMPLETE'));
 assert.ok(incomplete.candidates[0].reasons.includes('PREVIOUS_WEEK_BENCHMARK_INCOMPLETE'));
});

test('Saturday and Sunday show the same confirmed Friday breakouts for weekend review',()=>{
 for(const asOf of ['2026-11-14','2026-11-15']){
  const summary=run([make()],{asOf});
  assert.equal(summary.signalWeekExpected,'2026-11-09');
  assert.equal(summary.eligibleCount,1);
  assert.equal(summary.orderWindowOpen,false);
  assert.equal(summary.weekendResearchOnly,true);
  assert.equal(summary.candidates[0].orderAllowed,false);
  assert.deepEqual(summary.candidates[0].orderReasons,['MARKET_CLOSED_WEEKEND']);
  assert.equal(summary.candidates[0].quoteDay,friday);
 }
});
test('Friday cannot treat its own still-open ISO week as a completed signal',()=>{
 const summary=run([make()],{asOf:'2026-11-13'});
 assert.equal(summary.eligibleCount,0);
 assert.ok(summary.candidates[0].reasons.includes('SIGNAL_NOT_PREVIOUS_WEEK'));
});

test('duplicate scanner symbols cannot create duplicate PAPER candidates',()=>{
 const result=run([make('AC.PA'),make('AC.PA',{id:2})]);
 assert.equal(result.eligibleCount,0);
 assert.ok(result.candidates.every(x=>x.reasons.includes('DUPLICATE_OR_INVALID_SYMBOL')));
 assert.ok(result.candidates.every(x=>x.orderAllowed===false));
});
test('invalid ISO calendar dates fail closed',()=>{
 assert.throws(()=>run([make()],{asOf:'2026-02-30'}),/Invalid/);
});

test('Thursday signal cannot be certified by Friday quote',()=>{
 const r=run([make('AC.PA',{asOf:'2026-11-12'})]);
 assert.equal(r.eligibleCount,0);
});

test('coercible nonnumeric quote cannot authorize PAPER order',()=>{
 const r=run([make('AC.PA',{last:{day:friday,close:'100'}})]);
 assert.equal(r.eligibleCount,0);
 assert.ok(r.candidates[0].reasons.includes('INVALID_QUOTE_PRICE'));
});

test('truthy non-boolean eligibility cannot authorize PAPER orders',()=>{
 for(const eligible of ['false','true',1,{},[]]){
  const r=run([make('AC.PA',{eligible})]);
  assert.equal(r.eligibleCount,0);
  assert.equal(r.candidates[0].orderAllowed,false);
  assert.ok(r.candidates[0].reasons.includes('NO_CONFIRMED_BREAKOUT'));
 }
});

test('missing or malformed holdings cannot authorize PAPER screening',()=>{
 for(const positions of [undefined,null,{},'[]',[null],[{}],[{symbol:''}],[{symbol:' '}],[{symbol:42}]]){
  assert.throws(()=>screenPaperCandidates(scan([make()]),{...account,positions},
   {asOf:monday,benchmarkDay:friday}),/Invalid paper screening input/);
 }
});

test('MKD research-only mode cannot turn local PostgreSQL candles into PAPER entries',()=>{
 const screened=run([make()]);
 assert.equal(screened.candidates[0].eligible,true);
 const blocked=applyPaperDataSourceGate(screened,{mkdReadOnlyEnabled:true});
 assert.equal(blocked.mode,'RESEARCH_ONLY');
 assert.equal(blocked.paperEligible,false);
 assert.equal(blocked.executionAuthorized,false);
 assert.equal(blocked.eligibleCount,0);
 assert.equal(blocked.candidates[0].eligible,false);
 assert.equal(blocked.candidates[0].orderAllowed,false);
 assert.equal(blocked.candidates[0].quantity,0);
 assert.ok(blocked.candidates[0].reasons.includes('MKD_RESEARCH_ONLY_LOCAL_DATA_NOT_VERIFIED'));
 assert.equal(applyPaperDataSourceGate(screened,{mkdReadOnlyEnabled:false}),screened);
});

test('only the four incomplete MKD histories are excluded from PAPER while rows stay visible',()=>{
 const allowed=make('ALLOWED.PA');
 const excluded=['CSG.AS','FDXF','HONA','TPEIR.AT'].map((symbol,index)=>
  make(symbol,{id:index+10,currency:symbol==='FDXF'||symbol==='HONA'?'USD':'EUR'}));
 const unrelatedIncomplete=make('OTHER.PA',{id:20,paperEligible:false});
 const result=screenPaperCandidates(scan([allowed,...excluded,unrelatedIncomplete]),account,
  {asOf:monday,benchmarkDay:friday});
 const allowedRow=result.candidates.find(x=>x.symbol==='ALLOWED.PA');
 assert.equal(allowedRow.eligible,true);
 for(const symbol of ['CSG.AS','TPEIR.AT']){
  const row=result.candidates.find(x=>x.symbol===symbol);
  assert.equal(row.eligible,false);
  assert.equal(row.orderAllowed,false);
  assert.equal(row.quantity,0);
  assert.equal(row.excludedFromPaper,true);
  assert.ok(row.reasons.includes('TEMPORARILY_EXCLUDED_INCOMPLETE_MKD_HISTORY'));
 }
 assert.deepEqual(result.paperUniverseExclusions,[
  {symbol:'CSG.AS',reason:'TEMPORARILY_EXCLUDED_INCOMPLETE_MKD_HISTORY'},
  {symbol:'FDXF',reason:'TEMPORARILY_EXCLUDED_INCOMPLETE_MKD_HISTORY'},
  {symbol:'HONA',reason:'TEMPORARILY_EXCLUDED_INCOMPLETE_MKD_HISTORY'},
  {symbol:'TPEIR.AT',reason:'TEMPORARILY_EXCLUDED_INCOMPLETE_MKD_HISTORY'}
 ]);
 assert.equal(result.eligibleCount,1);
 const other=result.candidates.find(x=>x.symbol==='OTHER.PA');
 assert.equal(other.eligible,false);
 assert.ok(other.reasons.includes('RESEARCH_ONLY_DATA'));
 assert.ok(!other.reasons.includes('TEMPORARILY_EXCLUDED_INCOMPLETE_MKD_HISTORY'));
});
