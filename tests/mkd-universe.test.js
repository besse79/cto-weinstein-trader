import test from 'node:test';
import assert from 'node:assert/strict';
import {micCandidates,resolveMkdIdentity,scanMkdUniverse} from '../src/mkd-universe.mjs';

const asOf='2026-12-06T22:00:00Z',now=Date.parse('2026-12-06T23:00:00Z');
const ids={AAPL:'11111111-1111-4111-8111-111111111111',SPY:'22222222-2222-4222-8222-222222222222',
 'AC.PA':'33333333-3333-4333-8333-333333333333','EXSA.DE':'44444444-4444-4444-8444-444444444444'};
const currency=s=>s==='AAPL'||s==='SPY'?'USD':'EUR';
const expectedMic=s=>s==='AAPL'?'XNAS':s==='SPY'?'ARCX':s==='AC.PA'?'XPAR':'XETR';
const ok=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
function mockFetch(url){
 const u=new URL(url),symbol=u.searchParams.get('symbol'),mic=u.searchParams.get('mic');
 if(u.pathname==='/v1/instruments'){
  const expected=symbol==='AAPL'?'XNAS':symbol==='SPY'?'ARCX':symbol==='AC.PA'?'XPAR':'XETR';
  if(mic!==expected)return Promise.resolve(ok({detail:'not found'},404));
  return Promise.resolve(ok({symbol,mic,name:symbol,currency:currency(symbol),instrument_id:ids[symbol]}));
 }
 if(u.pathname==='/v1/observations/bars'){
  const symbol=Object.keys(ids).find(x=>ids[x]===u.searchParams.get('instrument_id'));
  const cur=currency(symbol),items=['2026-12-01','2026-12-02','2026-12-03','2026-12-04'].map((date,i)=>({
   date,open:100+i,high:102+i,low:99+i,close:101+i,volume:1000,currency:cur,
   observed_at:'2026-12-06T20:00:00Z',quality_status:'staged_unverified'}));
  return Promise.resolve(ok({instrument_id:ids[symbol],as_of:asOf,
   instrument_identity:{instrument_id:ids[symbol],provider:'yahoo',symbol,mic:expectedMic(symbol),
    currency:cur,valid_from:'2020-01-01T00:00:00Z',valid_to:null},
   point_in_time_verified:false,paper_eligible:false,items}));
 }
 throw Error('Unexpected '+u.pathname);
}

test('venue hints are validated against exact MKD identity; unsupported EUR venue is excluded',()=>{
 assert.deepEqual(micCandidates('AC.PA','EUR'),['XPAR']);
 assert.deepEqual(micCandidates('ALPHA.AT','EUR'),['XATH']);
 assert.deepEqual(micCandidates('AAPL','USD'),['XNAS','XNYS','ARCX','BATS']);
 assert.deepEqual(micCandidates('NO_SUFFIX','EUR'),[]);
});

test('identity resolution accepts only a unique exact venue match',async()=>{
 const identity=await resolveMkdIdentity({baseUrl:'https://mkd.example',symbol:'AAPL',currency:'USD',asOf,now,fetchImpl:mockFetch});
 assert.equal(identity.ok,true);assert.equal(identity.identity.mic,'XNAS');
 const unavailable=await resolveMkdIdentity({baseUrl:'https://mkd.example',symbol:'NO_SUFFIX',currency:'EUR',asOf,now,fetchImpl:mockFetch});
 assert.equal(unavailable.ok,false);assert.equal(unavailable.reason,'MIC_MAPPING_UNAVAILABLE');
});

test('full-universe research scan preserves every row and blocks undocumented staged provenance',async()=>{
 const result=await scanMkdUniverse({baseUrl:'https://mkd.example',asOf,start:'2026-12-01',end:'2026-12-04',now,
  instruments:[{symbol:'AAPL',name:'Apple',currency:'USD'},{symbol:'AC.PA',name:'Accor',currency:'EUR'},
   {symbol:'NO_SUFFIX',name:'Unknown',currency:'EUR'}],fetchImpl:mockFetch,concurrency:2});
 assert.equal(result.counts.total,3);assert.equal(result.counts.eligible,0);
 const aapl=result.results.find(x=>x.symbol==='AAPL');
 assert.equal(aapl.mic,'XNAS');assert.equal(aapl.coverage.barCount,4);
 assert.equal(aapl.qualityStatus,'staged_unverified');assert.equal(aapl.provider,null);
 assert.equal(aapl.paperEligible,false);assert.equal(aapl.executionAuthorized,false);
 assert.equal(aapl.exclusionReason,'PAPER_PROVENANCE_INCOMPLETE');
 const unknown=result.results.find(x=>x.symbol==='NO_SUFFIX');
 assert.equal(unknown.exclusionReason,'MIC_MAPPING_UNAVAILABLE');
 assert.equal(result.benchmarks.EUR.symbol,'EXSA.DE');assert.equal(result.benchmarks.USD.symbol,'SPY');
});

test('research API exposes the identity-history blocker while preserving exclusion and execution guards',async()=>{
 const result=await scanMkdUniverse({baseUrl:'https://mkd.example',asOf,start:'2026-12-01',end:'2026-12-04',now,
  instruments:[{symbol:'AC.PA',name:'Accor',currency:'EUR'}],fetchImpl:async url=>{
   const response=await mockFetch(url),u=new URL(url);
   if(u.pathname!=='/v1/observations/bars')return response;
   const body=await response.json();
   return ok({...body,instrument_identity:{...body.instrument_identity,
    valid_from:'2026-12-03T00:00:00Z'},items:body.items.map((bar,index)=>({...bar,
     provider:'yahoo',revision:index+1,published_at:'2026-12-06T20:00:00Z',
     first_available_at:'2026-12-06T20:00:00Z'}))});
  }});
 const row=result.results.find(x=>x.symbol==='AC.PA');
 assert.equal(row.identityValid,true);
 assert.equal(row.identityHistoryValid,false);
 assert.equal(row.provenanceComplete,true);
 assert.equal(row.paperDataTraceable,false);
 assert.equal(row.exclusionReason,'IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY');
 assert.ok(!row.reasons.includes('PAPER_PROVENANCE_INCOMPLETE'));
 assert.ok(row.reasons.includes('IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY'));
 assert.equal(row.paperEligible,false);
 assert.equal(row.executionAuthorized,false);
 assert.equal(row.eligible,false);
 assert.equal(result.executionAuthorized,false);
 assert.equal(result.paperEligible,false);
 assert.equal(result.counts.byReason.PAPER_PROVENANCE_INCOMPLETE,undefined);
 assert.equal(result.counts.byReason.IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY,1);
});

test('staged observations stay staged and cannot enter PAPER without actual provenance and MIC calendar',async()=>{
 const result=await scanMkdUniverse({baseUrl:'https://mkd.example',asOf,start:'2026-12-01',end:'2026-12-04',now,
  dataMode:'paper',instruments:[{symbol:'AC.PA',name:'Accor',currency:'EUR'}],fetchImpl:mockFetch});
 assert.equal(result.mode,'PAPER_CANDIDATES');
 assert.equal(result.certified,false);
 assert.equal(result.paperEligible,false);
 assert.ok(result.paperBlockReasons.includes('BENCHMARK_QUALITY_PROVENANCE_OR_MIC_CALENDAR_INCOMPLETE'));
 const row=result.results[0];
 assert.equal(row.qualityStatus,'staged_unverified');
 assert.equal(row.paperEligible,false);
 assert.equal(row.executionAuthorized,false);
 assert.ok(row.reasons.includes('PAPER_PROVENANCE_UNTRACEABLE'));
});

test('paper history before the active MKD identity interval is excluded, never projected backward',async()=>{
 const result=await scanMkdUniverse({baseUrl:'https://mkd.example',asOf,start:'2026-12-01',end:'2026-12-04',now,
  dataMode:'paper',instruments:[{symbol:'AC.PA',name:'Accor',currency:'EUR'}],fetchImpl:async url=>{
   const response=await mockFetch(url),u=new URL(url);
   if(u.pathname!=='/v1/observations/bars')return response;
   const body=await response.json();
   return ok({...body,instrument_identity:{...body.instrument_identity,
    valid_from:'2026-12-03T00:00:00Z'}});
  }});
 const row=result.results[0];
 assert.equal(row.identityHistoryValid,false);
 assert.equal(row.paperEligible,false);
 assert.ok(row.reasons.includes('IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY'));
});
