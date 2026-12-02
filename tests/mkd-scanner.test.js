import test from 'node:test';
import assert from 'node:assert/strict';
import {scanMkdResearch} from '../src/mkd-scanner.mjs';
import {screenPaperCandidates} from '../src/paper-candidates.mjs';

const asOf='2026-11-16T12:00:00Z';
function mock(currency='EUR'){
 return async url=>{
  const u=new URL(url),symbol=u.searchParams.get('symbol');
  if(u.pathname==='/v1/instruments')return Response.json({symbol,mic:u.searchParams.get('mic'),currency:symbol==='SPY'?'USD':currency,instrument_id:'11111111-1111-1111-1111-111111111111'});
  const items=Array.from({length:250},(_,i)=>{const date=new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10);return {date,currency,open:10,high:11,low:9,close:10,volume:100,provider:'fixture',revision:1,published_at:date+'T20:00:00Z',first_available_at:date+'T20:00:00Z'};});
  return Response.json({instrument_id:'11111111-1111-1111-1111-111111111111',items});
 };
}
const args={baseUrl:'https://example.test',symbol:'TEST.PA',mic:'XPAR',benchmarkSymbol:'EXSA.DE',benchmarkMic:'XETR',start:'2026-01-01',end:'2026-11-15',asOf,now:Date.parse(asOf)};
test('certified MKD scan stays explicitly research-only',async()=>{
 const result=await scanMkdResearch({...args,fetchImpl:mock()});
 assert.equal(result.source,'MKD');assert.equal(result.paperEligible,false);
 assert.equal(result.executionAuthorized,false);assert.equal(result.result.paperEligible,false);
});
test('cross-currency benchmark fails closed',async()=>{
 await assert.rejects(scanMkdResearch({...args,benchmarkSymbol:'SPY',fetchImpl:mock()}));
});
test('research provenance cannot produce a PAPER entry even with an eligible signal',()=>{
 const item={id:1,symbol:'TEST.PA',currency:'EUR',eligible:true,signal:'PHASE2_BREAKOUT',asOf:'2026-11-13',last:{day:'2026-11-13',close:10},supportCandidate:9,paperEligible:false};
 const result=screenPaperCandidates({results:[item]},{cash:500,equity:500,positions:[]},{asOf:'2026-11-16',benchmarkDay:'2026-11-13'});
 assert.equal(result.eligibleCount,0);assert.equal(result.candidates[0].orderAllowed,false);
 assert.ok(result.candidates[0].reasons.includes('RESEARCH_ONLY_DATA'));
});

test('stale research bars cannot present an actionable technical signal',async()=>{
 const result=await scanMkdResearch({...args,fetchImpl:mock()});
 assert.equal(result.result.signal,'STALE_DATA');
 assert.equal(result.result.eligible,false);
 assert.equal(result.result.watchStatus,'UNAVAILABLE');
});

test('observed data rejects an invalid instrument identifier before requesting bars',async()=>{
 let calls=0;
 const fetchImpl=async url=>{
  calls++;
  const u=new URL(url);
  return Response.json({symbol:u.searchParams.get('symbol'),mic:u.searchParams.get('mic'),currency:'EUR',instrument_id:'bad'});
 };
 await assert.rejects(scanMkdResearch({...args,observed:true,fetchImpl}),/Instrument mismatch/);
 assert.equal(calls,2); // asset and benchmark resolve concurrently; neither requests bars
});

test('research scan provenance blocks the PAPER screen even when the signal is overridden',async()=>{
 const research=await scanMkdResearch({...args,fetchImpl:mock()});
 const result=screenPaperCandidates({...research,results:[{...research.result,eligible:true,signal:'PHASE2_BREAKOUT',asOf:'2026-11-13',last:{day:'2026-11-13',close:10},supportCandidate:9}]},
  {cash:500,equity:500,positions:[]},{asOf:'2026-11-16',benchmarkDay:'2026-11-13'});
 assert.equal(result.eligibleCount,0);
 assert.ok(result.candidates[0].reasons.includes('RESEARCH_ONLY_DATA'));
});
