import test from 'node:test';
import assert from 'node:assert/strict';
import {micCandidates,resolveMkdIdentity,scanMkdUniverse} from '../src/mkd-universe.mjs';
import {screenPaperCandidates} from '../src/paper-candidates.mjs';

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

function paperFixture({missingProvider=false,identityStartsAtLastSession=false,wrongCalendar=false,
 missingBenchmarkLastSession=false}={}){
 const stockId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const benchmarkId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const firstMonday=Date.parse('2025-01-06T12:00:00Z');
 const weeks=72;
 const rows=[];
 for(let i=0;i<weeks;i++){
  const weeklyClose=i<30?150-i*1.6:i===weeks-1?112.6:109+(i%4)*.25;
  const weeklyVolume=i===weeks-1?20000:10000;
  const benchmarkClose=104-i*.08;
  for(let weekday=0;weekday<5;weekday++){
   const day=new Date(firstMonday+(i*7+weekday)*86400000).toISOString().slice(0,10);
   const stamp=new Date(Date.parse(day+'T00:00:00Z')+32*60*60*1000).toISOString();
   const makeBar=(close,volume,id)=>({date:day,open:close,high:close+.3,low:close-.3,close,
    volume,currency:'EUR',quality_status:'staged_unverified',observed_at:stamp,
    provider:missingProvider?null:'yahoo',revision:missingProvider?null:1,
    published_at:missingProvider?null:stamp,first_available_at:missingProvider?null:stamp});
   rows.push({id:stockId,symbol:'AC.PA',mic:'XPAR',bar:makeBar(weeklyClose,weeklyVolume,stockId)});
   rows.push({id:benchmarkId,symbol:'EXSA.DE',mic:'XETR',bar:makeBar(benchmarkClose,10000,benchmarkId)});
  }
 }
 const lastDay=rows.filter(x=>x.symbol==='AC.PA').at(-1).bar.date;
 const asOf=new Date(Date.parse(lastDay+'T00:00:00Z')+48*60*60*1000).toISOString();
 const days=[...new Set(rows.filter(x=>x.symbol==='AC.PA').map(x=>x.bar.date))];
 const expectedSessionsByMic={XPAR:days,XETR:days};
 if(wrongCalendar)expectedSessionsByMic.XPAR=days.filter((_,i)=>i!==10);
 return {asOf,lastDay,days,expectedSessionsByMic,now:Date.parse(asOf),
  instruments:[{id:1,symbol:'AC.PA',name:'Accor',currency:'EUR'}],stockId,benchmarkId,
  fetchImpl:async url=>{
   const u=new URL(url);
   if(u.pathname==='/v1/instruments'){
    const symbol=u.searchParams.get('symbol'),mic=u.searchParams.get('mic');
    const id=symbol==='AC.PA'?stockId:symbol==='EXSA.DE'?benchmarkId:null;
    const expectedMic=symbol==='AC.PA'?'XPAR':'XETR';
    if(!id||mic!==expectedMic)return ok({detail:'not found'},404);
    return ok({symbol,mic,name:symbol,currency:'EUR',instrument_id:id});
   }
   if(u.pathname==='/v1/observations/bars'){
    const id=u.searchParams.get('instrument_id');
    const isStock=id===stockId,symbol=isStock?'AC.PA':'EXSA.DE',mic=isStock?'XPAR':'XETR';
    let items=rows.filter(x=>x.id===id&&x.bar.date>=u.searchParams.get('start')&&
     x.bar.date<=u.searchParams.get('end')).map(x=>x.bar);
    if(isStock&&identityStartsAtLastSession)items=items;
    if(!isStock&&missingBenchmarkLastSession)items=items.slice(0,-1);
    return ok({instrument_id:id,as_of:asOf,point_in_time_verified:false,paper_eligible:false,
     instrument_identity:{instrument_id:id,provider:'yahoo',symbol,mic,currency:'EUR',
      valid_from:identityStartsAtLastSession&&isStock?lastDay+'T00:00:00Z':'2020-01-01T00:00:00Z',
      valid_to:null},items});
   }
   throw Error('Unexpected '+u.pathname);
  }};
}

async function paperScan(fixture){
 return scanMkdUniverse({baseUrl:'https://mkd.example',asOf:fixture.asOf,
  start:fixture.days[0],end:fixture.lastDay,now:fixture.now,dataMode:'paper',includeBars:true,
  expectedSessionsByMic:fixture.expectedSessionsByMic,instruments:fixture.instruments,
  fetchImpl:fixture.fetchImpl});
}

test('MKD PAPER scanner admits an actual Weinstein breakout only with identity, EUR, calendar and provenance gates',async()=>{
 const fixture=paperFixture();
 const scan=await paperScan(fixture);
 assert.equal(scan.source,'MKD_VERSIONED_READ_ONLY');
 assert.equal(scan.mode,'PAPER_CANDIDATES');
 assert.equal(scan.certified,false);
 assert.equal(scan.paperEligible,true);
 assert.equal(scan.executionAuthorized,false);
 const row=scan.results[0];
 assert.equal(row.qualityStatus,'staged_unverified');
 assert.equal(row.currency,'EUR');
 assert.equal(row.identityValid,true);
 assert.equal(row.identityHistoryValid,true);
 assert.equal(row.dataFresh,true);
 assert.equal(row.sessionCoverageComplete,true);
 assert.equal(row.paperDataTraceable,true);
 assert.equal(row.paperEligible,true);
 assert.equal(row.signal,'PHASE2_BREAKOUT');
 assert.equal(row.eligible,true);
 const followingMonday=new Date(Date.parse(fixture.lastDay+'T12:00:00Z')+3*86400000)
  .toISOString().slice(0,10);
 const screened=screenPaperCandidates(scan,{initial:500,cash:500,equity:500,positions:[]},{
  asOf:followingMonday,benchmarkDay:fixture.lastDay,useMicCalendar:true,
  expectedBenchmarkDay:fixture.lastDay});
 assert.equal(screened.eligibleCount,1);
 assert.equal(screened.candidates[0].eligible,true);
 assert.equal(screened.candidates[0].orderAllowed,true);
 assert.equal(screened.candidates[0].currency,'EUR');
 assert.equal(screened.candidates[0].quoteDay,fixture.lastDay);
 assert.equal(screened.candidates[0].quantity,1);
 assert.equal(screened.cash,500,'screening itself never changes cash or writes an order');
});

test('MKD PAPER candidate is rejected when staged provenance is absent',async()=>{
 const scan=await paperScan(paperFixture({missingProvider:true}));
 assert.equal(scan.paperEligible,false);
 assert.equal(scan.results[0].paperEligible,false);
 assert.ok(scan.results[0].reasons.includes('PAPER_PROVENANCE_UNTRACEABLE'));
});

test('MKD PAPER candidate is rejected when the identity interval does not cover its history',async()=>{
 const scan=await paperScan(paperFixture({identityStartsAtLastSession:true}));
 assert.equal(scan.results[0].identityValid,true);
 assert.equal(scan.results[0].identityHistoryValid,false);
 assert.equal(scan.results[0].paperEligible,false);
 assert.ok(scan.results[0].reasons.includes('IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY'));
});

test('MKD PAPER candidate is rejected for incomplete instrument or benchmark calendars',async t=>{
 await t.test('instrument calendar',async()=>{
  const scan=await paperScan(paperFixture({wrongCalendar:true}));
  assert.equal(scan.paperEligible,true,'the benchmark is complete; the instrument row remains blocked');
  assert.equal(scan.results[0].sessionCoverageComplete,false);
  assert.equal(scan.results[0].eligible,false);
 });
 await t.test('benchmark calendar',async()=>{
  const scan=await paperScan(paperFixture({missingBenchmarkLastSession:true}));
  assert.equal(scan.paperEligible,false);
  assert.ok(scan.paperBlockReasons.includes('BENCHMARK_QUALITY_PROVENANCE_OR_MIC_CALENDAR_INCOMPLETE'));
 });
});

test('MKD scanner cannot convert a PAPER signal into a funded order beyond available risk capital',async()=>{
 const fixture=paperFixture();
 const scan=await paperScan(fixture);
 const followingMonday=new Date(Date.parse(fixture.lastDay+'T12:00:00Z')+3*86400000)
  .toISOString().slice(0,10);
 const screened=screenPaperCandidates(scan,{initial:500,cash:4,equity:500,positions:[]},{
  asOf:followingMonday,benchmarkDay:fixture.lastDay,useMicCalendar:true,
  expectedBenchmarkDay:fixture.lastDay});
 assert.equal(screened.eligibleCount,0);
 assert.ok(screened.candidates[0].reasons.includes('INSUFFICIENT_CAPITAL_OR_RISK'));
});
