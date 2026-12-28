/**
 * W V4.2-A: read-only MKD market data adapter.
 * Strictly no DDL/DML; the operational Weinstein scanner remains on local
 * PostgreSQL until a real W<->MKD parity gate is approved.
 * MKD's absence is visible: the local fallback is NEVER called "MKD".
 */
export class MkdUnavailable extends Error {
 constructor(message){super(message);this.name='MkdUnavailable'}
}
export class MkdInvalidData extends Error {
 constructor(message){super(message);this.name='MkdInvalidData'}
}
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const CURRENCY=new Set(['EUR','USD']);
const finite=x=>typeof x==='number'&&Number.isFinite(x);
function exactUtcNanoseconds(value){
 if(typeof value!=='string')return null;
 const match=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
 if(!match)return null;
 const [,wall,fraction='',zone]=match;
 const wallMs=Date.parse(wall+'Z');
 if(!Number.isFinite(wallMs)||new Date(wallMs).toISOString().slice(0,19)!==wall)return null;
 if(zone!=='Z'){
  const offset=/^[+-](\d{2}):(\d{2})$/.exec(zone);
  if(!offset||Number(offset[1])>14||Number(offset[2])>59||Number(offset[1])===14&&Number(offset[2])!==0)return null;
 }
 const epochMs=Date.parse(wall+zone);
 if(!Number.isFinite(epochMs))return null;
 return BigInt(epochMs)*1_000_000n+BigInt(fraction.padEnd(9,'0'));
}
function sameUtcInstant(left,right){
 const a=exactUtcNanoseconds(left),b=exactUtcNanoseconds(right);
 return a!==null&&b!==null&&a===b;
}
const utcTime=v=>{
 const time=Date.parse(v);
 if(typeof v!=='string'||!Number.isFinite(time)||!/(Z|[+-]\d\d:\d\d)$/.test(v))
  throw new MkdInvalidData('MKD requires timezone-aware timestamps');
 return time;
};
function dateDay(x){
 const time=typeof x==='string'?Date.parse(x+'T12:00:00Z'):NaN;
 if(typeof x!=='string'||!DAY.test(x)||!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==x)
  throw new MkdInvalidData('Invalid ISO session date');
 return x;
}
export function checkedBaseUrl(value){
 if(typeof value!=='string'||!value.trim())throw new MkdUnavailable('MKD_URL_UNCONFIGURED');
 let u;
 try{u=new URL(value)}catch{throw new MkdInvalidData('Invalid MKD endpoint')}
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||
   !['http:','https:'].includes(u.protocol))
  throw new MkdInvalidData('MKD endpoint must be a clean HTTPS or internal HTTP origin');
 if(u.protocol==='http:'&&!['localhost','127.0.0.1','host.docker.internal','mkd','market-data-hub'].includes(u.hostname))
  throw new MkdInvalidData('External cleartext MKD endpoints forbidden');
 return u.origin;
}
function checkAsOf(asOf,now){
 const at=utcTime(asOf);
 if(at>now)throw new MkdInvalidData('Future MKD as_of not allowed');
 return at;
}
async function requestJson(base,path,params,fetchImpl){
 const u=new URL(path,checkedBaseUrl(base));for(const [key,value] of Object.entries(params))u.searchParams.set(key,String(value));
 const signal=AbortSignal.timeout(6000);
 function unavailable(e,stage){
  const code=e?.cause?.code??e?.code;
  const kind=signal.aborted||e?.name==='TimeoutError'?'TIMEOUT':
   ['EAI_AGAIN','ENOTFOUND','ECONNRESET','ECONNREFUSED','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT'].includes(code)?code:'TRANSPORT';
  return new MkdUnavailable('MKD_NETWORK_UNAVAILABLE '+kind+' '+stage+' '+path);
 }
 let r;
 try{
  r=await fetchImpl(u.toString(),{cache:'no-store',headers:{Accept:'application/json'},
    signal});
 }catch(e){throw unavailable(e,'headers')}
 if(r.status===404||r.status===429||r.status>=500)
  throw new MkdUnavailable('MKD_HTTP_'+r.status);
 if(!r.ok)throw new MkdInvalidData('MKD_HTTP_'+r.status);
 try{return await r.json()}catch(e){
  if(signal.aborted||e?.name==='TimeoutError'||e?.cause?.code)throw unavailable(e,'body');
  throw new MkdInvalidData('Invalid MKD JSON')
 }
}
export function validateMkdBars(document,{currency,asOf,start,end,provider}={}){
 const at=utcTime(asOf);
 dateDay(start);dateDay(end);
 if(!document||!Array.isArray(document.items)||document.items.length===0||
  document.items.length>1000)throw new MkdInvalidData('MKD certified bars missing or over limit');
 const dates=new Set();
 const bars=[];
 let previousDay=null;
 for(const b of document.items){
  const day=dateDay(b.date);
  if(previousDay!==null&&day<=previousDay)throw new MkdInvalidData('MKD bars must be strictly chronological');
  previousDay=day;
  if(day<start||day>end||day>asOf.slice(0,10)||dates.has(day)||!CURRENCY.has(b.currency)||
     b.currency!==currency||!Number.isSafeInteger(b.volume)||b.volume<0)
   throw new MkdInvalidData('MKD bar identity, currency, or volume invalid');
  const prices=['open','high','low','close'].map(k=>Number(b[k]));
  if(['open','high','low','close'].some(k=>b[k]===null||b[k]===undefined)||
    !prices.every(x=>finite(x)&&x>0)||
    prices[1]<Math.max(prices[0],prices[2],prices[3])||
    prices[2]>Math.min(prices[0],prices[1],prices[3]))
   throw new MkdInvalidData('MKD invalid OHLC values');
  if(utcTime(b.published_at)>at||utcTime(b.first_available_at)>at)
   throw new MkdInvalidData('MKD look-ahead timestamp');
  const observedAt=typeof b.observed_at==='string'?b.observed_at:null;
  if(observedAt!==null&&utcTime(observedAt)>at)throw new MkdInvalidData('MKD look-ahead timestamp');
  if(typeof b.provider!=='string'||!b.provider||provider!==undefined&&b.provider!==provider||
     !Number.isInteger(b.revision)||b.revision<1)
   throw new MkdInvalidData('MKD bar provenance incomplete');
  dates.add(day);
  bars.push({day,open:prices[0],high:prices[1],low:prices[2],
    close:prices[3],volume:b.volume,currency:b.currency,provider:b.provider,
    revision:b.revision,qualityStatus:'valid',source:'MKD',
    publishedAt:b.published_at,firstAvailableAt:b.first_available_at,
    observedAt,provenanceComplete:true});
 }
 return bars;
}
export async function fetchMkdInstrument({baseUrl,symbol,mic,asOf,
 fetchImpl=fetch,now=Date.now()}){
 if(!/^[A-Z0-9.^-]{1,24}$/.test(symbol)||!/^[A-Z0-9]{4}$/.test(mic))
  throw new MkdInvalidData('Invalid instrument identifier');
 checkAsOf(asOf,now);
 const inst=await requestJson(baseUrl,'/v1/instruments',{symbol,mic,as_of:asOf},fetchImpl);
 if(inst.symbol!==symbol||inst.mic!==mic||!CURRENCY.has(inst.currency)||
   !/^[a-f0-9-]{36}$/i.test(inst.instrument_id)||typeof inst.name!=='string'||!inst.name.trim())
  throw new MkdInvalidData('MKD instrument identity is ambiguous or inconsistent');
 return {source:'MKD',instrumentId:inst.instrument_id,symbol,mic,
  name:inst.name,currency:inst.currency,asOf};
}
function validateInstrumentIdentity(identity,{instrumentId,symbol,mic,currency,asOf}={}){
 const cutoff=utcTime(asOf);
 const validFrom=typeof identity?.valid_from==='string'?utcTime(identity.valid_from):NaN;
 const validTo=identity?.valid_to===null?null:
  typeof identity?.valid_to==='string'?utcTime(identity.valid_to):NaN;
 if(!identity||identity.instrument_id!==instrumentId||identity.symbol!==symbol||identity.mic!==mic||
  identity.currency!==currency||!CURRENCY.has(identity.currency)||
  typeof identity.provider!=='string'||!identity.provider.trim()||
  !Number.isFinite(validFrom)||validFrom>cutoff||
  validTo!==null&&(!Number.isFinite(validTo)||validTo<=cutoff))
  throw new MkdInvalidData('MKD instrument identity is invalid at as_of');
 return {...identity,verifiedAt:asOf};
}
export async function fetchMkdCalendarSessions({baseUrl,mic,start,endExclusive,fetchImpl=fetch}){
 if(!/^[A-Z0-9]{4}$/.test(mic)||!DAY.test(start)||!DAY.test(endExclusive)||endExclusive<=start)
  throw new MkdInvalidData('Invalid MIC calendar range');
 const data=await requestJson(baseUrl,'/v1/calendars/sessions',
  {mic,start,end_exclusive:endExclusive},fetchImpl);
 if(data.mic!==mic||typeof data.calendar!=='string'||!data.calendar||
   data.calendar_source!=='exchange_calendars'||data.calendar_version!=='4.13.4'||
   data.start!==start||data.end_exclusive!==endExclusive||!Array.isArray(data.items))
  throw new MkdInvalidData('MKD MIC calendar identity/version contract invalid');
 let prior=null;
 const sessions=data.items.map(row=>{
  const day=dateDay(row?.date);
  if(typeof row.opens_at!=='string'||typeof row.closes_at!=='string'||
   !/(Z|\+00:00)$/.test(row.opens_at)||!/(Z|\+00:00)$/.test(row.closes_at))
   throw new MkdInvalidData('MKD MIC calendar timestamps must be UTC');
  const opensAt=utcTime(row?.opens_at),closesAt=utcTime(row?.closes_at);
  if(day<start||day>=endExclusive||prior!==null&&day<=prior||closesAt<=opensAt)
   throw new MkdInvalidData('MKD MIC calendar sessions invalid or out of order');
  prior=day;
  return {date:day,opensAt:row.opens_at,closesAt:row.closes_at};
 });
 return {source:'MKD_CALENDAR',mic,calendar:data.calendar,calendarSource:data.calendar_source,
  calendarVersion:data.calendar_version,start,endExclusive,sessions,days:sessions.map(x=>x.date)};
}
export async function fetchMkdBars({baseUrl,symbol,mic,start,end,asOf,provider='yahoo',
 fetchImpl=fetch,now=Date.now()}){
 checkAsOf(asOf,now);
 if(!/^[A-Za-z0-9]{1,40}$/.test(provider))throw new MkdInvalidData('Invalid MKD provider');
 if(dateDay(end)<dateDay(start)||end>asOf.slice(0,10))
  throw new MkdInvalidData('Invalid date range');
 const inst=await fetchMkdInstrument({baseUrl,symbol,mic,asOf,fetchImpl,now});
 const doc=await requestJson(baseUrl,'/v1/bars',{
  instrument_id:inst.instrumentId,start,end,as_of:asOf,provider,limit:1000
 },fetchImpl);
 if(doc.instrument_id!==inst.instrumentId)
  throw new MkdInvalidData('MKD bars instrument mismatch');
 const instrumentIdentity=doc.instrument_identity
  ?validateInstrumentIdentity(doc.instrument_identity,{instrumentId:inst.instrumentId,symbol,mic,
   currency:inst.currency,asOf:doc.as_of??asOf}):null;
 if(instrumentIdentity&&(doc.as_of!==asOf||instrumentIdentity.provider!==provider))
  throw new MkdInvalidData('MKD certified identity provider or as_of mismatch');
 const bars=validateMkdBars(doc,{currency:inst.currency,asOf,start,end,provider});
 return {...inst,instrumentIdentity,provider,qualityStatus:'valid',bars,
    latest:bars.at(-1).day,verified:true,
    paperEligible:!!instrumentIdentity&&bars.every(x=>typeof x.observedAt==='string'),backtestEligible:true};
}
export function validateMkdFx(record,{date,asOf}){
 const at=utcTime(asOf);
 if(!record||record.base!=='EUR'||record.quote!=='USD'||
    record.effective_date!==date||dateDay(date)>asOf.slice(0,10))
  throw new MkdInvalidData('MKD FX identity/date mismatch');
 const rate=Number(record.rate);
 if(record.rate===null||record.rate===undefined||!finite(rate)||rate<=0||
    utcTime(record.published_at)>at||utcTime(record.first_available_at)>at||
    typeof record.provider!=='string'||!record.provider||
    !Number.isInteger(record.revision)||record.revision<1)
  throw new MkdInvalidData('MKD FX rate, timestamp or provenance invalid');
 return {source:'MKD',base:'EUR',quote:'USD',date,rate,asOf,
  provider:record.provider,revision:record.revision,
  publishedAt:record.published_at,firstAvailableAt:record.first_available_at};
}
export async function fetchMkdFx({baseUrl,date,asOf,fetchImpl=fetch,now=Date.now()}){
 checkAsOf(asOf,now);dateDay(date);
 const data=await requestJson(baseUrl,'/v1/fx',{
  base:'EUR',quote:'USD',date,as_of:asOf
 },fetchImpl);
 return validateMkdFx(data,{date,asOf});
}
export async function getPreviewBars({enabled=false,localRead,...options}){
 if(typeof localRead!=='function')throw new Error('Read-only local datasource required');
 if(!enabled){
  return {...await localRead(),'source':'W_LOCAL','mkdEnabled':false,verified:false};
 }
 try{
  return {...await fetchMkdBars(options),mkdEnabled:true};
 }catch(err){
  if(!(err instanceof MkdUnavailable))throw err; // malformed: fail closed!
  const local=await localRead();
  return {...local,source:'W_LOCAL_FALLBACK',mkdEnabled:true,verified:false,
    fallbackReason:err.message};
 }
}

export async function fetchMkdObservations({baseUrl,symbol,mic,start,end,asOf,fetchImpl=fetch,now=Date.now()}){
 checkAsOf(asOf,now);
 if(dateDay(start)>dateDay(end)||end>=asOf.slice(0,10))throw new MkdInvalidData('Invalid observation range');
 const inst=await fetchMkdInstrument({baseUrl,symbol,mic,asOf,fetchImpl,now});
 const bars=await fetchMkdObservationBars({baseUrl,instrumentId:inst.instrumentId,currency:inst.currency,
  symbol,mic,expectedIdentity:inst,start,end,asOf,fetchImpl,now});
 return {...inst,instrumentIdentity:bars.instrumentIdentity??null,source:'MKD',provider:null,providerAvailable:false,qualityStatus:'staged_unverified',bars,
  latest:bars.at(-1)?.day??null,verified:false,paperEligible:false,backtestEligible:false,
  warning:'Données non certifiées — simulation uniquement.'};
}

export async function fetchMkdObservationBars({baseUrl,instrumentId,currency,symbol=null,mic=null,expectedIdentity=null,
 start,end,asOf,fetchImpl=fetch,now=Date.now()}){
 const at=checkAsOf(asOf,now);
 if(dateDay(start)>dateDay(end)||end>=asOf.slice(0,10))throw new MkdInvalidData('Invalid observation range');
 if(!/^[a-f0-9-]{36}$/i.test(instrumentId)||!CURRENCY.has(currency))throw new MkdInvalidData('Instrument mismatch');
 const doc=await requestJson(baseUrl,'/v1/observations/bars',{instrument_id:instrumentId,start,end,as_of:asOf,limit:1000},fetchImpl);
 if(doc.instrument_id!==instrumentId||doc.paper_eligible!==false||doc.point_in_time_verified!==false||!Array.isArray(doc.items)||doc.items.length>1000)
  throw new MkdInvalidData('Observation provenance mismatch');
 let instrumentIdentity=null;
 if(expectedIdentity){
  // MKD returns its PostgreSQL timestamptz as UTC with microseconds, while
  // the caller commonly sends a millisecond ISO string ending in Z. Compare
  // exact instants, not textual encodings; naive, malformed and different
  // instants still fail closed.
  if(!sameUtcInstant(doc.as_of,asOf))throw new MkdInvalidData('MKD observation as_of mismatch');
  instrumentIdentity=validateInstrumentIdentity(doc.instrument_identity,{instrumentId,symbol,mic,currency,asOf:doc.as_of});
 }
 if(doc.items.length===0){
  const empty=[];Object.defineProperty(empty,'instrumentIdentity',{value:instrumentIdentity});return empty;
 }
 let previousDay=null;
 const bars=doc.items.map(b=>{
  const day=dateDay(b.date),observedAt=b.observed_at,observedTime=utcTime(observedAt);
  const prices=['open','high','low','close'].map(k=>Number(b[k]));
  if(previousDay!==null&&day<=previousDay||day<start||day>end||day>=asOf.slice(0,10)||
   b.currency!==currency||!CURRENCY.has(b.currency)||b.quality_status!=='staged_unverified'||
   observedTime>at||day>=observedAt.slice(0,10)||
   !Number.isSafeInteger(b.volume)||b.volume<0||
   ['open','high','low','close'].some(k=>b[k]===null||b[k]===undefined)||
   !prices.every(x=>finite(x)&&x>0)||prices[1]<Math.max(prices[0],prices[2],prices[3])||
   prices[2]>Math.min(prices[0],prices[1],prices[3]))
   throw new MkdInvalidData('Invalid MKD observation, provenance, currency or date ordering');
  previousDay=day;
  // Preserve optional provenance only when the endpoint actually supplies it.
  // Never infer a provider, publication time, availability time or revision.
  const provider=typeof b.provider==='string'&&b.provider.trim()?b.provider:null;
  const revision=Number.isInteger(b.revision)&&b.revision>0?b.revision:null;
  const publishedAt=typeof b.published_at==='string'?b.published_at:null;
  const firstAvailableAt=typeof b.first_available_at==='string'?b.first_available_at:null;
  if(publishedAt!==null&&utcTime(publishedAt)>at||firstAvailableAt!==null&&utcTime(firstAvailableAt)>at)
   throw new MkdInvalidData('MKD observation look-ahead timestamp');
  const blockedReasons=[
   ...(provider?[]:['PROVIDER_NOT_EXPOSED_BY_MKD_OBSERVATIONS']),
   ...(publishedAt?[]:['PUBLISHED_AT_NOT_EXPOSED_BY_MKD_OBSERVATIONS']),
   ...(firstAvailableAt?[]:['FIRST_AVAILABLE_AT_NOT_EXPOSED_BY_MKD_OBSERVATIONS'])
  ];
  return {day,open:prices[0],high:prices[1],low:prices[2],close:prices[3],
   volume:b.volume,currency:b.currency,provider,revision,
   qualityStatus:'staged_unverified',source:'MKD',observedAt,
   firstAvailableAt,publishedAt,provenanceComplete:!!provider&&revision!==null&&!!publishedAt&&!!firstAvailableAt,
   backtestEligible:false,paperEligible:false,blockedReasons};
 });
 Object.defineProperty(bars,'instrumentIdentity',{value:instrumentIdentity});
 return bars;
}
