import test from 'node:test';
import assert from 'node:assert/strict';
import {scanMkdResearch} from '../src/mkd-scanner.mjs';
import {screenPaperCandidates} from '../src/paper-candidates.mjs';

const asOf='2026-11-16T12:00:00Z';
function mock(currency='EUR'){
 return async url=>{
  const u=new URL(url),symbol=u.searchParams.get('symbol');
  if(u.pathname==='/v1/instruments')return Response.json({symbol,mic:u.searchParams.get('mic'),name:symbol,currency:symbol==='SPY'?'USD':currency,instrument_id:'11111111-1111-1111-1111-111111111111'});
  const items=Array.from({length:250},(_,i)=>{const date=new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10);return {date,currency,open:10,high:11,low:9,close:10,volume:100,provider:'yahoo',revision:1,published_at:date+'T20:00:00Z',first_available_at:date+'T20:00:00Z'};});
  return Response.json({instrument_id:'11111111-1111-1111-1111-111111111111',items});
 };
}
const args={baseUrl:'https://example.test',symbol:'TEST.PA',mic:'XPAR',benchmarkSymbol:'EXSA.DE',benchmarkMic:'XETR',start:'2026-01-01',end:'2026-11-15',asOf,now:Date.parse(asOf)};
test('certified MKD scan stays explicitly research-only',async()=>{
 const result=await scanMkdResearch({...args,fetchImpl:mock()});
 assert.equal(result.source,'MKD');assert.equal(result.paperEligible,false);
 assert.equal(result.executionAuthorized,false);assert.equal(result.result.paperEligible,false);
});
test('stale research bars cannot retain an actionable technical signal',async()=>{
 const result=await scanMkdResearch({...args,fetchImpl:mock()});
 assert.equal(result.result.signal,'STALE_DATA');
 assert.equal(result.result.eligible,false);
 assert.equal(result.result.stage,'DATA_UNAVAILABLE');
 assert.equal(result.result.watchStatus,'UNAVAILABLE');
 assert.equal(result.result.paperEligible,false);
});
test('empty observation history reports NO_DATA instead of a technical setup',async()=>{
 const empty=async url=>{
  const u=new URL(url);let symbol=u.searchParams.get('symbol');
  if(u.pathname==='/v1/observations/bars')symbol=u.searchParams.get('instrument_id')==='22222222-2222-2222-2222-222222222222'?'EXSA.DE':'TEST.PA';
  const instrumentId=symbol==='EXSA.DE'?'22222222-2222-2222-2222-222222222222':'11111111-1111-1111-1111-111111111111';
  if(u.pathname==='/v1/instruments')return Response.json({symbol,mic:u.searchParams.get('mic'),name:symbol,
   currency:symbol==='SPY'?'USD':'EUR',instrument_id:instrumentId});
  if(u.pathname==='/v1/observations/bars')return Response.json({instrument_id:instrumentId,as_of:asOf,
   instrument_identity:{instrument_id:instrumentId,provider:'yahoo',
    symbol,mic:symbol==='EXSA.DE'?'XETR':symbol==='SPY'?'ARCX':'XPAR',
    currency:symbol==='SPY'?'USD':'EUR',valid_from:'2020-01-01T00:00:00Z',valid_to:null},
   paper_eligible:false,point_in_time_verified:false,items:[]});
  throw Error('Unexpected endpoint '+u.pathname);
 };
 const result=await scanMkdResearch({...args,observed:true,fetchImpl:empty});
 assert.equal(result.result.signal,'NO_DATA');
 assert.equal(result.result.eligible,false);
 assert.equal(result.result.reasons[0],'NO_DATA');
 assert.equal(result.result.paperEligible,false);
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
