import test from 'node:test';
import assert from 'node:assert/strict';
import {screenPaperCandidates} from '../src/paper-candidates.mjs';
import {micCandidates,resolveMkdIdentity,scanMkdUniverse} from '../src/mkd-universe.mjs';
import {stagedPaperProvenanceValid} from '../src/mkd-paper-cycle.mjs';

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

test('staged PAPER uses an exact active current identity without projecting it into historical validity',async()=>{
 const start='2025-04-20',end='2026-12-04';
 const asOfPaper='2026-12-06T22:00:00Z',nowPaper=Date.parse('2026-12-06T23:00:00Z');
 const dayList=[];
 for(let d=new Date(start+'T12:00:00Z');d.toISOString().slice(0,10)<=end;d.setUTCDate(d.getUTCDate()+1))
  if(d.getUTCDay()!==0&&d.getUTCDay()!==6)dayList.push(d.toISOString().slice(0,10));
 const cutoff=new Date(Date.parse(asOfPaper.slice(0,10)+'T00:00:00Z')-300*86400000).toISOString().slice(0,10);
 const activeDays=dayList.filter(day=>day>=cutoff);
 const identities={'AC.PA':ids['AC.PA'],'EXSA.DE':ids['EXSA.DE']};
 const fixtureFetch=async url=>{
  const u=new URL(url),symbol=u.searchParams.get('symbol'),mic=u.searchParams.get('mic');
  if(u.pathname==='/v1/instruments'){
   if(!identities[symbol]||mic!==(symbol==='AC.PA'?'XPAR':'XETR'))return ok({},404);
   return ok({symbol,mic,name:symbol,currency:'EUR',instrument_id:identities[symbol]});
  }
  if(u.pathname==='/v1/observations/bars'){
   const actual=Object.keys(identities).find(key=>identities[key]===u.searchParams.get('instrument_id'));
   const missing=fixtureFetch.missingDay;
   const items=dayList.filter(day=>day!==missing).map((date,index)=>({date,
    open:100+index/100,high:102+index/100,low:99+index/100,close:101+index/100,
    volume:100000,currency:'EUR',observed_at:'2026-12-06T20:00:00Z',
    published_at:'2026-12-06T20:00:00Z',first_available_at:'2026-12-06T20:00:00Z',
    provider:'yahoo',revision:index+1,quality_status:'staged_unverified'}));
   return ok({instrument_id:identities[actual],as_of:asOfPaper,paper_eligible:false,
    point_in_time_verified:false,instrument_identity:{instrument_id:identities[actual],provider:'yahoo',
     symbol:actual,mic:actual==='AC.PA'?'XPAR':'XETR',currency:'EUR',
     valid_from:'2026-11-27T22:39:03Z',valid_to:null},items});
  }
  throw Error('Unexpected '+u.pathname);
 };
 const expectedSessionsByMic={XPAR:dayList,XETR:dayList};
 const scan=()=>scanMkdUniverse({baseUrl:'https://mkd.example',asOf:asOfPaper,start,end,now:nowPaper,
  dataMode:'paper',expectedSessionsByMic,instruments:[{symbol:'AC.PA',name:'Accor',currency:'EUR'}],fetchImpl:fixtureFetch});

 const complete=await scan(),row=complete.results[0];
 assert.equal(row.instrumentId,ids['AC.PA']);
 assert.equal(row.instrumentIdentity.instrument_id,row.instrumentId);
 assert.equal(row.identityValid,true);assert.equal(row.identityHistoryValid,false);
 assert.equal(row.paperIdentityValid,true);assert.equal(row.paperDataTraceable,true);
 assert.equal(row.qualityStatus,'staged_unverified');assert.equal(row.dataQualified,false);
 assert.equal(complete.certified,false);assert.equal(complete.paperEligible,true);
 assert.equal(row.paperEligible,false); // real fixture has no confirmed entry signal
 assert.notEqual(row.exclusionReason,'IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY');
 assert.equal(row.sessionCoverageComplete,true);

 // The one known Xetra gap from 2025 is outside the 300-day strategy window.
 fixtureFetch.missingDay='2025-10-24';
 const oldGap=await scan();
 assert.equal(oldGap.results[0].sessionCoverageComplete,true);
 fixtureFetch.missingDay=null;

 fixtureFetch.missingDay=activeDays[Math.floor(activeDays.length/2)];
 const missing=await scan();
 assert.equal(missing.results[0].sessionCoverageComplete,false);
 assert.equal(missing.results[0].exclusionReason,'SESSION_COVERAGE_MISMATCH');
 fixtureFetch.missingDay=null;

 // A genuine identity expiry and missing provenance remain hard blockers.
 const expiredFetch=async url=>{
  const response=await fixtureFetch(url),u=new URL(url);
  if(u.pathname!=='/v1/observations/bars')return response;
  const body=await response.json();
  return ok({...body,instrument_identity:{...body.instrument_identity,valid_to:'2026-12-05T00:00:00Z'}});
 };
 const expired=await scanMkdUniverse({baseUrl:'https://mkd.example',asOf:asOfPaper,start,end,now:nowPaper,
  dataMode:'paper',expectedSessionsByMic,instruments:[{symbol:'AC.PA',name:'Accor',currency:'EUR'}],fetchImpl:expiredFetch});
 assert.equal(expired.results[0].exclusionReason,'MKD_OBSERVATIONS_UNAVAILABLE');
 const unprovenFetch=async url=>{
  const response=await fixtureFetch(url),u=new URL(url);
  if(u.pathname!=='/v1/observations/bars')return response;
  const body=await response.json();
  return ok({...body,items:body.items.map(({provider,...item})=>item)});
 };
 const unproven=await scanMkdUniverse({baseUrl:'https://mkd.example',asOf:asOfPaper,start,end,now:nowPaper,
  dataMode:'paper',expectedSessionsByMic,instruments:[{symbol:'AC.PA',name:'Accor',currency:'EUR'}],fetchImpl:unprovenFetch});
 assert.equal(unproven.results[0].paperDataTraceable,false);
 assert.equal(unproven.results[0].exclusionReason,'PAPER_PROVENANCE_UNTRACEABLE');
});

test('paper history before first-seen identity remains staged and is blocked when provenance is incomplete',async()=>{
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
 assert.equal(row.paperIdentityValid,true);
 assert.ok(row.reasons.includes('PAPER_PROVENANCE_UNTRACEABLE'));
 assert.ok(!row.reasons.includes('IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY'));
});

test('staged PAPER requires 52 completed weeks and coherent provenance on every benchmark bar',async()=>{
 const sessionDays=[];
 for(let date=Date.parse('2025-12-08T00:00:00Z');date<=Date.parse('2026-12-04T00:00:00Z');date+=86400000){
  const weekday=new Date(date).getUTCDay();
  if(weekday>=1&&weekday<=5)sessionDays.push(new Date(date).toISOString().slice(0,10));
 }
 assert.equal(sessionDays.length,260);
 let responseDays=sessionDays;
 const fixtureFetch=async url=>{
  const u=new URL(url),symbol=u.searchParams.get('symbol'),mic=u.searchParams.get('mic');
  if(u.pathname==='/v1/instruments'){
   const expected=symbol==='AAPL'?'XNAS':'ARCX';
   if(mic!==expected)return ok({detail:'not found'},404);
   return ok({symbol,mic,name:symbol,currency:'USD',instrument_id:ids[symbol]});
  }
  if(u.pathname==='/v1/observations/bars'){
   const symbol=Object.keys(ids).find(x=>ids[x]===u.searchParams.get('instrument_id'));
   const items=responseDays.map((date,index)=>({date,open:100,high:102,low:99,close:101,
    volume:1000,currency:'USD',quality_status:'staged_unverified',provider:'yahoo',revision:index+1,
    published_at:date+'T20:00:00Z',first_available_at:date+'T20:01:00Z',
    observed_at:new Date(Date.parse(date+'T00:00:00Z')+86400000+60000).toISOString()}));
   return ok({instrument_id:ids[symbol],as_of:asOf,point_in_time_verified:false,paper_eligible:false,
    instrument_identity:{instrument_id:ids[symbol],provider:'yahoo',symbol,mic:expectedMic(symbol),
     currency:'USD',valid_from:'2025-01-01T00:00:00Z',valid_to:null},items});
  }
  throw Error('Unexpected '+u.pathname);
 };
 const run=async days=>{
  responseDays=days;
  return scanMkdUniverse({baseUrl:'https://mkd.example',asOf,
   start:days[0],end:days.at(-1),now,dataMode:'paper',fetchImpl:fixtureFetch,
   expectedSessionsByMic:{XNAS:days,ARCX:days},
   instruments:[{symbol:'AAPL',name:'Apple',currency:'USD'}]});
 };
 const full=await run(sessionDays);
 const fullRow=full.results[0];
 assert.equal(fullRow.weeks,52);
 assert.equal(fullRow.identityHistoryValid,true);
 assert.equal(fullRow.paperDataTraceable,true);
 assert.equal(fullRow.sessionCoverageComplete,true);
 assert.equal(fullRow.dataFresh,true);
 assert.ok(!fullRow.reasons.includes('PAPER_HISTORY_BELOW_52_WEEKS'));
 assert.ok(!fullRow.reasons.includes('PAPER_PROVENANCE_UNTRACEABLE'));
 assert.equal(fullRow.paperWarning,'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY');
 assert.equal(fullRow.dataQualified,false);
 assert.equal(fullRow.executionAuthorized,false);
 assert.equal(full.paperEligible,true);
 const short=await run(sessionDays.slice(5));
 assert.ok(short.results[0].weeks<52);
 assert.ok(short.results[0].reasons.includes('PAPER_HISTORY_BELOW_52_WEEKS'));
 assert.equal(short.results[0].paperEligible,false);
 responseDays=sessionDays;
 const incoherent=await scanMkdUniverse({baseUrl:'https://mkd.example',asOf,
  start:sessionDays[0],end:sessionDays.at(-1),now,dataMode:'paper',
  expectedSessionsByMic:{XNAS:sessionDays,ARCX:sessionDays},
  instruments:[{symbol:'AAPL',name:'Apple',currency:'USD'}],fetchImpl:async url=>{
   const response=await fixtureFetch(url),u=new URL(url);
   if(u.pathname!=='/v1/observations/bars')return response;
   const body=await response.json();
   return ok({...body,items:body.items.map((bar,index)=>index===0
    ?{...bar,first_available_at:'2025-12-08T19:59:00Z'}:bar)});
  }});
 assert.equal(incoherent.results[0].paperDataTraceable,false);
 assert.ok(incoherent.results[0].reasons.includes('PAPER_PROVENANCE_UNTRACEABLE'));
});

test('PAPER execution independently rejects incoherent staged trade-bar provenance',()=>{
 const bar={day:'2026-12-04',source:'MKD',qualityStatus:'staged_unverified',provider:'yahoo',revision:4,
  publishedAt:'2026-12-04T20:00:00Z',firstAvailableAt:'2026-12-04T20:01:00Z',
  observedAt:'2026-12-05T00:01:00Z',paperEligible:false};
 assert.equal(stagedPaperProvenanceValid(bar),true);
 assert.equal(stagedPaperProvenanceValid({...bar,firstAvailableAt:'2026-12-04T19:59:00Z'}),false);
 assert.equal(stagedPaperProvenanceValid({...bar,observedAt:'2026-12-04T20:02:00Z'}),false);
 assert.equal(stagedPaperProvenanceValid({...bar,provider:null}),false);
});

// Synthetic bars for the offline scanner only. No account or order endpoint.
function paperFixture({missingProvider=false,identityStartsAtLastSession=false,wrongCalendar=false,expired=false,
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
   const makeBar=(close,volume)=>({date:day,open:close,high:close+.3,low:close-.3,close,
    volume,currency:'EUR',quality_status:'staged_unverified',observed_at:stamp,
    provider:missingProvider?null:'yahoo',revision:missingProvider?null:1,
    published_at:missingProvider?null:stamp,first_available_at:missingProvider?null:stamp});
   rows.push({id:stockId,symbol:'AC.PA',mic:'XPAR',bar:makeBar(weeklyClose*.80,weeklyVolume)});
   rows.push({id:benchmarkId,symbol:'EXSA.DE',mic:'XETR',bar:makeBar(benchmarkClose,10000)});
  }
 }
 const lastDay=rows.filter(x=>x.symbol==='AC.PA').at(-1).bar.date;
 const asOf=new Date(Date.parse(lastDay+'T00:00:00Z')+48*60*60*1000).toISOString();
 const days=[...new Set(rows.filter(x=>x.symbol==='AC.PA').map(x=>x.bar.date))];
 const expectedSessionsByMic={XPAR:days,XETR:days};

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
    if(isStock&&wrongCalendar)items=items.filter((_,i)=>i!==items.length-5);
    if(!isStock&&missingBenchmarkLastSession)items=items.slice(0,-1);
    return ok({instrument_id:id,as_of:asOf,point_in_time_verified:false,paper_eligible:false,
     instrument_identity:{instrument_id:id,provider:'yahoo',symbol,mic,currency:'EUR',
      valid_from:identityStartsAtLastSession&&isStock?lastDay+'T00:00:00Z':'2020-01-01T00:00:00Z',
      valid_to:isStock&&expired?lastDay+'T23:59:59Z':null},items});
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

test('MKD PAPER scanner admits a simulated Weinstein breakout only with identity, EUR, calendar and provenance gates',async()=>{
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
 assert.ok(screened.candidates[0].quantity>0);
 assert.ok(screened.candidates[0].maxPlannedLoss<=5);
 assert.equal(screened.cash,500,'screening itself never changes cash or writes an order');
});

test('MKD PAPER candidate is rejected when staged provenance is absent',async()=>{
 const scan=await paperScan(paperFixture({missingProvider:true}));
 assert.equal(scan.paperEligible,false);
 assert.equal(scan.results[0].paperEligible,false);
 assert.ok(scan.results[0].reasons.includes('PAPER_PROVENANCE_UNTRACEABLE'));
});

test('A later first observation never certifies earlier history or authorizes execution',async()=>{
 const scan=await paperScan(paperFixture({identityStartsAtLastSession:true}));
 const [row]=scan.results;
 assert.equal(row.identityHistoryValid,false);
 assert.equal(row.paperIdentityValid,true);
 assert.equal(row.dataQualified,false);
 assert.equal(row.executionAuthorized,false);
 assert.equal(scan.certified,false);
 assert.equal(scan.executionAuthorized,false);
});

test('MKD PAPER excludes an instrument whose identity expired before the cutoff',async()=>{
 const scan=await paperScan(paperFixture({expired:true}));
 const [row]=scan.results;
 assert.equal(row.paperEligible,false);
 assert.equal(row.executionAuthorized,false);
 assert.ok(row.reasons.includes('MKD instrument identity is invalid at as_of'));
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
