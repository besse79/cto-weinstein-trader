import test from 'node:test';
import assert from 'node:assert/strict';
import {checkedBaseUrl,fetchMkdBars,fetchMkdCalendarSessions,fetchMkdObservations,fetchMkdFx,getPreviewBars,validateMkdBars,
  validateMkdFx,MkdInvalidData} from '../src/mkd-readonly.mjs';
const asOf='2026-11-15T14:00:00Z';
const now=Date.parse('2026-11-15T17:00:00Z');
const id='00000000-0000-4000-8000-000000000001';
const instrument={instrument_id:id,symbol:'AC.PA',mic:'XPAR',
  name:'Accor',currency:'EUR'};
const validBar={date:'2026-11-13',open:43,high:45,low:42,close:44,volume:10000,
  currency:'EUR',provider:'yahoo',revision:1,
  published_at:'2026-11-13T21:00:00Z',first_available_at:'2026-11-13T21:00:00Z',
  observed_at:'2026-11-13T21:00:00Z'};
const ok=(body,status=200)=>({ok:status>=200&&status<300,status,
  json:async()=>body});
function mockFetch(url){
 const u=new URL(url);
 if(u.pathname==='/v1/instruments')return Promise.resolve(ok(instrument));
 if(u.pathname==='/v1/bars'){
  assert.equal(u.searchParams.get('provider'),'yahoo');
  return Promise.resolve(ok({instrument_id:id,items:[validBar]}));
 }
 throw Error('Unexpected endpoint');
}
test('strict read-only MKD bars contract and as_of',async()=>{
 const result=await fetchMkdBars({baseUrl:'http://mkd:8000',symbol:'AC.PA',mic:'XPAR',
   start:'2026-11-11',end:'2026-11-13',asOf,fetchImpl:mockFetch,now});
 assert.equal(result.source,'MKD');
 assert.equal(result.verified,true);
 assert.equal(result.bars[0].close,44);
 assert.equal(result.bars[0].qualityStatus,'valid');
 assert.equal(result.bars[0].provider,'yahoo');
 assert.equal(result.bars[0].provenanceComplete,true);
 assert.equal(result.latest,'2026-11-13');
});
test('MIC calendar is fetched read-only and validates exact sessions, source and pinned version',async()=>{
 const calendar={mic:'XPAR',calendar:'XPAR',calendar_source:'exchange_calendars',calendar_version:'4.13.4',
  start:'2026-11-13',end_exclusive:'2026-11-17',items:[
   {date:'2026-11-13',opens_at:'2026-11-13T08:00:00+00:00',closes_at:'2026-11-13T16:30:00+00:00'},
   {date:'2026-11-16',opens_at:'2026-11-16T08:00:00+00:00',closes_at:'2026-11-16T16:30:00+00:00'}]};
 const result=await fetchMkdCalendarSessions({baseUrl:'http://mkd:8000',mic:'XPAR',start:'2026-11-13',
  endExclusive:'2026-11-17',fetchImpl:async url=>{
   const u=new URL(url);assert.equal(u.pathname,'/v1/calendars/sessions');
   assert.equal(u.searchParams.get('mic'),'XPAR');assert.equal(u.searchParams.get('end_exclusive'),'2026-11-17');
   return ok(calendar);
  }});
 assert.deepEqual(result.days,['2026-11-13','2026-11-16']);
 assert.equal(result.calendarVersion,'4.13.4');
 await assert.rejects(()=>fetchMkdCalendarSessions({baseUrl:'http://mkd:8000',mic:'XPAR',
  start:'2026-11-13',endExclusive:'2026-11-17',fetchImpl:async()=>ok({...calendar,calendar_version:'4.13.3'})}),
  /calendar identity\/version/);
 await assert.rejects(()=>fetchMkdCalendarSessions({baseUrl:'http://mkd:8000',mic:'XPAR',
  start:'2026-11-13',endExclusive:'2026-11-17',fetchImpl:async()=>ok({...calendar,items:[...calendar.items,calendar.items[1]]})}),
  /sessions invalid/);
});
test('currency mismatch and Yahoo-type inconsistent candles reject without any fallback',()=>{
 assert.throws(()=>validateMkdBars({items:[{...validBar,currency:'USD'}]},{
   currency:'EUR',asOf,start:'2026-11-13',end:'2026-11-13'}),MkdInvalidData);
 assert.throws(()=>validateMkdBars({items:[{...validBar,high:43}]},{
   currency:'EUR',asOf,start:'2026-11-13',end:'2026-11-13'}),MkdInvalidData);
});
test('malformed calendar dates fail as MKD validation errors, not date-conversion exceptions',()=>{
 assert.throws(()=>validateMkdBars({items:[{...validBar,date:'2026-99-99'}]}, {
  currency:'EUR',asOf,start:'2026-11-13',end:'2026-11-13'}),MkdInvalidData);
});
test('unpublished future prices rejected at point in time',()=>{
 assert.throws(()=>validateMkdBars({items:[{...validBar,
   first_available_at:'2026-11-16T14:00:00Z'}]},{
   currency:'EUR',asOf,start:'2026-11-13',end:'2026-11-13'}),/look-ahead/);
});
test('MKD 404 falls back to identified local bars; no mislabelling',async()=>{
 const localRead=async()=>({currency:'EUR',symbol:'AC.PA',bars:[{day:'2026-11-13'}]});
 const result=await getPreviewBars({enabled:true,baseUrl:'http://mkd:8000',
   symbol:'AC.PA',mic:'XPAR',start:'2026-11-11',end:'2026-11-13',
   asOf,localRead,fetchImpl:async()=>ok({},404),now});
 assert.equal(result.source,'W_LOCAL_FALLBACK');
 assert.equal(result.verified,false);
 assert.match(result.fallbackReason,/MKD_HTTP_404/);
});
test('feature flag off makes no MKD network request',async()=>{
 let requests=0;
 const result=await getPreviewBars({enabled:false,baseUrl:'https://mismatch.invalid',
  symbol:'AC.PA',mic:'XPAR',start:'2026-11-11',end:'2026-11-13',
  asOf,localRead:async()=>({symbol:'AC.PA',bars:[]}),
  fetchImpl:async()=>{requests++;throw Error('Must not fetch MKD')}});
 assert.equal(requests,0);assert.equal(result.source,'W_LOCAL');
 assert.equal(result.mkdEnabled,false);
});
test('invalid MKD data must not fallback silently',async()=>{
 let calls=0;
 await assert.rejects(()=>getPreviewBars({enabled:true,baseUrl:'http://mkd:8000',
   symbol:'AC.PA',mic:'XPAR',start:'2026-11-11',end:'2026-11-13',
   asOf,now,
   localRead:async()=>{calls++;return {}},
   fetchImpl:async url=>{
     if(new URL(url).pathname==='/v1/instruments')return ok(instrument);
     return ok({instrument_id:id,items:[{...validBar,low:46}]});
   }}),MkdInvalidData);
 assert.equal(calls,0);
});
test('MKD origin refuses external plaintext or embedded passwords',()=>{
 assert.equal(checkedBaseUrl('http://mkd:8000'),'http://mkd:8000');
 assert.equal(checkedBaseUrl('http://host.docker.internal:8000'),'http://host.docker.internal:8000');
 assert.throws(()=>checkedBaseUrl('http://evil.example:8000'),/cleartext/);
 assert.throws(()=>checkedBaseUrl('https://a:b@example.org'),/clean/);
});
test('FX EUR/USD PIT uses published_at and first_available_at',async()=>{
 const doc={base:'EUR',quote:'USD',effective_date:'2026-11-13',
   rate:'1.10',provider:'FREE_REFERENCE',revision:1,
   published_at:'2026-11-13T20:00:00Z',
   first_available_at:'2026-11-13T20:00:00Z'};
 const fx=await fetchMkdFx({baseUrl:'http://mkd:8000',date:'2026-11-13',
   asOf,now,fetchImpl:async()=>ok(doc)});
 assert.equal(fx.rate,1.1);
 assert.throws(()=>validateMkdFx({...doc,first_available_at:'2026-11-16T12:00:00Z'},
    {date:'2026-11-13',asOf}),/provenance invalid/);
});
test('reject future as_of and unavailable FX, never infer a default price',async()=>{
 await assert.rejects(()=>fetchMkdFx({baseUrl:'http://mkd:8000',
  date:'2026-11-13',asOf:'2026-11-17T00:00:00Z',
  now,fetchImpl:async()=>{throw Error('Not called')}}),/Future MKD/);
});

test('staged observations preserve observed time and never infer missing provenance fields',async()=>{
 const observedAt='2026-11-14T20:00:00Z';
 const result=await fetchMkdObservations({baseUrl:'http://mkd:8000',symbol:'AC.PA',mic:'XPAR',
  start:'2026-11-13',end:'2026-11-13',asOf,now,
  fetchImpl:async url=>{
   const u=new URL(url);
   if(u.pathname==='/v1/instruments')return ok(instrument);
   if(u.pathname==='/v1/observations/bars')return ok({instrument_id:id,as_of:asOf,
    instrument_identity:{instrument_id:id,provider:'yahoo',symbol:'AC.PA',mic:'XPAR',
     currency:'EUR',valid_from:'2020-01-01T00:00:00Z',valid_to:null},
    point_in_time_verified:false,paper_eligible:false,items:[{
     date:'2026-11-13',open:43,high:45,low:42,close:44,volume:10000,currency:'EUR',
     observed_at:observedAt,quality_status:'staged_unverified'}]});
   throw Error('Unexpected endpoint '+u.pathname);
  }});
 const bar=result.bars[0];
 assert.equal(result.source,'MKD');assert.equal(result.provider,null);
 assert.equal(result.providerAvailable,false);
 assert.equal(result.paperEligible,false);assert.equal(result.backtestEligible,false);
 assert.equal(bar.qualityStatus,'staged_unverified');assert.equal(bar.observedAt,observedAt);
 assert.equal(bar.provider,null);
 assert.equal(bar.firstAvailableAt,null);assert.equal(bar.publishedAt,null);
 assert.equal(bar.revision,null);assert.equal(bar.provenanceComplete,false);
 assert.ok(bar.blockedReasons.includes('PUBLISHED_AT_NOT_EXPOSED_BY_MKD_OBSERVATIONS'));
 assert.ok(bar.blockedReasons.includes('FIRST_AVAILABLE_AT_NOT_EXPOSED_BY_MKD_OBSERVATIONS'));
 assert.ok(bar.blockedReasons.includes('PROVIDER_NOT_EXPOSED_BY_MKD_OBSERVATIONS'));
});

test('staged observation preserves provenance that MKD actually exposes without certifying it',async()=>{
 const result=await fetchMkdObservations({baseUrl:'http://mkd:8000',symbol:'AC.PA',mic:'XPAR',
  start:'2026-11-13',end:'2026-11-13',asOf,now,
  fetchImpl:async url=>{
   const u=new URL(url);
   if(u.pathname==='/v1/instruments')return ok(instrument);
   if(u.pathname==='/v1/observations/bars')return ok({instrument_id:id,as_of:asOf,
    instrument_identity:{instrument_id:id,provider:'yahoo',symbol:'AC.PA',mic:'XPAR',
     currency:'EUR',valid_from:'2020-01-01T00:00:00Z',valid_to:null},
    point_in_time_verified:false,paper_eligible:false,items:[{
     ...validBar,revision:7,observed_at:'2026-11-14T20:00:00Z',
     published_at:'2026-11-14T20:00:00Z',first_available_at:'2026-11-14T20:00:00Z',
     quality_status:'staged_unverified'}]});
   throw Error('Unexpected endpoint '+u.pathname);
  }});
 const bar=result.bars[0];
 assert.equal(bar.qualityStatus,'staged_unverified');
 assert.equal(bar.provider,'yahoo');assert.equal(bar.revision,7);
 assert.equal(bar.provenanceComplete,true);
 assert.deepEqual(bar.blockedReasons,[]);
 assert.equal(bar.paperEligible,false);assert.equal(bar.backtestEligible,false);
});
test('observation as_of accepts an exact instant encoded with a UTC offset and microseconds',async()=>{
 for(const returnedAsOf of ['2026-11-15T14:00:00.000000+00:00','2026-11-15T15:00:00.000000+01:00']){
  const result=await fetchMkdObservations({baseUrl:'http://mkd:8000',symbol:'AC.PA',mic:'XPAR',
   start:'2026-11-13',end:'2026-11-13',asOf,now,
   fetchImpl:async url=>{
    const u=new URL(url);
    if(u.pathname==='/v1/instruments')return ok(instrument);
    if(u.pathname==='/v1/observations/bars')return ok({instrument_id:id,as_of:returnedAsOf,
     instrument_identity:{instrument_id:id,provider:'yahoo',symbol:'AC.PA',mic:'XPAR',
      currency:'EUR',valid_from:'2020-01-01T00:00:00Z',valid_to:null},
     point_in_time_verified:false,paper_eligible:false,items:[{
      ...validBar,observed_at:'2026-11-14T20:00:00Z',quality_status:'staged_unverified'}]});
    throw Error('Unexpected endpoint '+u.pathname);
   }});
  assert.equal(result.bars.length,1);
  assert.equal(result.bars[0].qualityStatus,'staged_unverified');
 }
});
test('observation as_of rejects a one-microsecond difference and naive timestamp',async()=>{
 for(const returnedAsOf of ['2026-11-15T14:00:00.000001Z','2026-11-15T14:00:00.000']){
  await assert.rejects(()=>fetchMkdObservations({baseUrl:'http://mkd:8000',symbol:'AC.PA',mic:'XPAR',
   start:'2026-11-13',end:'2026-11-13',asOf,now,
   fetchImpl:async url=>{
    const u=new URL(url);
    if(u.pathname==='/v1/instruments')return ok(instrument);
    if(u.pathname==='/v1/observations/bars')return ok({instrument_id:id,as_of:returnedAsOf,
     instrument_identity:{instrument_id:id,provider:'yahoo',symbol:'AC.PA',mic:'XPAR',
      currency:'EUR',valid_from:'2020-01-01T00:00:00Z',valid_to:null},
     point_in_time_verified:false,paper_eligible:false,items:[]});
    throw Error('Unexpected endpoint '+u.pathname);
   }}),/MKD observation as_of mismatch/);
 }
});
test('staged observation timestamp cannot be future or on/after its session date',async()=>{
 for(const observed_at of ['2026-11-16T18:00:00Z','2026-11-13T23:59:59Z']){
  await assert.rejects(()=>fetchMkdObservations({baseUrl:'http://mkd:8000',symbol:'AC.PA',mic:'XPAR',
   start:'2026-11-13',end:'2026-11-13',asOf,now,
   fetchImpl:async url=>{
    const u=new URL(url);
    if(u.pathname==='/v1/instruments')return ok(instrument);
    return ok({instrument_id:id,as_of:asOf,
     instrument_identity:{instrument_id:id,provider:'yahoo',symbol:'AC.PA',mic:'XPAR',
      currency:'EUR',valid_from:'2020-01-01T00:00:00Z',valid_to:null},
     point_in_time_verified:false,paper_eligible:false,items:[{
     date:'2026-11-13',open:43,high:45,low:42,close:44,volume:10000,currency:'EUR',
     observed_at,quality_status:'staged_unverified'}]});
   }}),/Invalid MKD observation/);
 }
});
test('staged scan rejects expired or ambiguously mapped MKD identity at its point-in-time as_of',async()=>{
 await assert.rejects(()=>fetchMkdObservations({baseUrl:'http://mkd:8000',symbol:'AC.PA',mic:'XPAR',
  start:'2026-11-13',end:'2026-11-13',asOf,now,fetchImpl:async url=>{
   const u=new URL(url);if(u.pathname==='/v1/instruments')return ok(instrument);
   return ok({instrument_id:id,as_of:asOf,
    instrument_identity:{instrument_id:id,provider:'yahoo',symbol:'AC.PA',mic:'XPAR',currency:'EUR',
     valid_from:'2020-01-01T00:00:00Z',valid_to:'2026-11-12T23:59:59Z'},paper_eligible:false,point_in_time_verified:false,items:[]});
  }}),/identity is invalid at as_of/);
});
test('identity validity timestamps are timezone-aware and valid_to is exclusive',async()=>{
 const base={instrument_id:id,provider:'yahoo',symbol:'AC.PA',mic:'XPAR',currency:'EUR',
  valid_from:'2020-01-01T00:00:00Z',valid_to:asOf};
 await assert.rejects(()=>fetchMkdObservations({baseUrl:'http://mkd:8000',symbol:'AC.PA',mic:'XPAR',
  start:'2026-11-13',end:'2026-11-13',asOf,now,fetchImpl:async url=>{
   const u=new URL(url);if(u.pathname==='/v1/instruments')return ok(instrument);
   return ok({instrument_id:id,as_of:asOf,instrument_identity:base,
    paper_eligible:false,point_in_time_verified:false,items:[]});
  }}),/identity is invalid at as_of/);
});

test('out-of-order MKD bars fail closed',()=>{
 const later={...validBar,date:'2026-11-14',published_at:'2026-11-14T10:00:00Z',first_available_at:'2026-11-14T10:00:00Z'};
 assert.throws(()=>validateMkdBars({items:[later,validBar]},{currency:'EUR',asOf,start:'2026-11-13',end:'2026-11-14'}),/chronological/);
});
