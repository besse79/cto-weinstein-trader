import {fetchMkdBars,fetchMkdInstrument,fetchMkdObservations} from './mkd-readonly.mjs';
import {scanWeinstein} from './weinstein.mjs';
import {explainSetup} from './weinstein-explain.mjs';
import {assessWatch} from './weinstein-watch.mjs';

const SUFFIX_MIC={
 '.L':'XLON','.DE':'XETR','.PA':'XPAR','.SW':'XSWX','.ST':'XSTO',
 '.MI':'XMIL','.AS':'XAMS','.MC':'XMAD','.CO':'XCSE','.OL':'XOSL',
 '.HE':'XHEL','.WA':'XWAR','.BR':'XBRU','.VI':'XWBO','.IR':'XDUB','.LS':'XLIS',
 '.AT':'XATH'
};
const US_MICS=['XNAS','XNYS','ARCX','BATS'];
const BENCHMARKS={EUR:{symbol:'EXSA.DE',mic:'XETR'},USD:{symbol:'SPY',mic:'ARCX'}};
const dayMs=86400000;
function resolvedCalendar(expectedSessionsByMic,mic,start,end,asOf){
 const raw=expectedSessionsByMic?.[mic];
 if(!Array.isArray(raw)||raw.length===0)return {available:false,days:[]};
 const days=[...raw];
 if(days.some((day,i)=>typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||
   day<start||day>end||day>asOf.slice(0,10)||(i>0&&day<=days[i-1])))
  return {available:false,days:[]};
 return {available:true,days};
}
function sameDays(expected,bars){return expected.length>0&&expected.length===bars.length&&
 expected.every((day,i)=>bars[i]?.day===day);}
// Staged PAPER needs 52 complete weeks, roughly 364 calendar days. Gaps
// outside the evaluated window do not invalidate today's simulation.
const PAPER_HISTORY_DAYS=364;
function samePaperWindowDays(expected,bars,asOf){
 if(!Array.isArray(bars)||!bars.length)return false;
 const cutoff=new Date(Date.parse(asOf.slice(0,10)+'T00:00:00Z')-PAPER_HISTORY_DAYS*dayMs)
  .toISOString().slice(0,10);
 const expectedWindow=expected.filter(day=>day>=cutoff&&day<=asOf.slice(0,10));
 const barsWindow=bars.filter(bar=>bar.day>=cutoff&&bar.day<=asOf.slice(0,10)).map(bar=>bar.day);
 return expectedWindow.length>0&&sameDays(expectedWindow,barsWindow.map(day=>({day})));
}
function stagedTimestampOrderIsValid(bar){
 const published=Date.parse(bar?.publishedAt),available=Date.parse(bar?.firstAvailableAt),observed=Date.parse(bar?.observedAt);
 return Number.isFinite(published)&&Number.isFinite(available)&&Number.isFinite(observed)&&
  published<=available&&available<=observed&&
  bar.day<new Date(observed).toISOString().slice(0,10);
}
function identityCoversObservedHistory(identity,bars){
 if(!identity||!Array.isArray(bars)||!bars.length)return false;
 const validFromDay=String(identity.valid_from??'').slice(0,10);
 const validToDay=identity.valid_to===null?null:String(identity.valid_to).slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(validFromDay)||validToDay!==null&&!/^\d{4}-\d{2}-\d{2}$/.test(validToDay))return false;
 // The observations endpoint exposes validity instants but not a bar's
 // exchange-session open/close instants. Reject boundary dates conservatively
 // so an identity introduced after an old bar cannot be projected backwards.
 return bars.every(bar=>bar.day>validFromDay&&(validToDay===null||bar.day<validToDay));
}

export function micCandidates(symbol,currency){
 if(typeof symbol!=='string'||!['EUR','USD'].includes(currency))return [];
 const suffix=Object.keys(SUFFIX_MIC).find(x=>symbol.endsWith(x));
 if(suffix)return [SUFFIX_MIC[suffix]];
 // Probe a bounded set of known US venues; accept only a unique exact MKD identity.
 return currency==='USD'?US_MICS:[];
}

export async function resolveMkdIdentity({baseUrl,symbol,currency,asOf,fetchImpl=fetch,now=Date.now()}){
 const candidates=micCandidates(symbol,currency);
 if(!candidates.length)return {ok:false,reason:'MIC_MAPPING_UNAVAILABLE',candidateMics:[]};
 const matches=[],errors=[];
 for(const mic of candidates){
  try{
   const identity=await fetchMkdInstrument({baseUrl,symbol,mic,asOf,fetchImpl,now});
   if(identity.currency!==currency)errors.push('CURRENCY_MISMATCH:'+mic);
   else matches.push({...identity,mic});
  }catch(error){
   const message=String(error?.message??error);
   if(message.includes('MKD_HTTP_404'))continue;
   errors.push(message);
  }
 }
 if(errors.length)return {ok:false,reason:'MKD_IDENTITY_LOOKUP_FAILED',candidateMics:candidates,errors};
 if(matches.length===0)return {ok:false,reason:'MKD_INSTRUMENT_NOT_FOUND',candidateMics:candidates};
 if(matches.length!==1)return {ok:false,reason:'MKD_MIC_AMBIGUOUS',candidateMics:candidates,
  matches:matches.map(({mic,instrumentId})=>({mic,instrumentId}))};
 return {ok:true,identity:matches[0],candidateMics:candidates};
}

async function loadAsset({instrument,baseUrl,start,end,asOf,fetchImpl,now,dataMode='research'}){
 const resolved=await resolveMkdIdentity({baseUrl,symbol:instrument.symbol,
  currency:instrument.currency,asOf,fetchImpl,now});
 if(!resolved.ok)return {instrument,source:'MKD',qualityStatus:'unavailable',
  paperEligible:false,executionAuthorized:false,eligible:false,exclusionReason:resolved.reason,
  micCandidates:resolved.candidateMics,errors:resolved.errors??[]};
 let observations;
 try{
  observations=dataMode==='certified'
   ?await fetchMkdBars({baseUrl,symbol:instrument.symbol,mic:resolved.identity.mic,
    start,end,asOf,provider:'yahoo',fetchImpl,now})
   :await fetchMkdObservations({baseUrl,symbol:instrument.symbol,
    mic:resolved.identity.mic,start,end,asOf,fetchImpl,now});
 }catch(error){
  return {instrument,identity:resolved.identity,source:'MKD',qualityStatus:'unavailable',
   paperEligible:false,executionAuthorized:false,eligible:false,
   exclusionReason:'MKD_OBSERVATIONS_UNAVAILABLE',errors:[String(error?.message??error)]};
 }
 const bars=observations.bars;
 const identityValid=!!observations.instrumentIdentity;
 const identityHistoryValid=identityCoversObservedHistory(observations.instrumentIdentity,bars);
 const identity=observations.instrumentIdentity;
 // MKD valid_from is the identifier record's first-seen timestamp, not a
 // historical listing-effective date. PAPER may use staged observations
 // only when the exact UUID/symbol/MIC/currency identity is active at asOf;
 // backtests and certified reads retain the full point-in-time history gate.
 const paperIdentityValid=!!identity&&identity.instrument_id===resolved.identity.instrumentId&&
  identity.symbol===instrument.symbol&&identity.mic===resolved.identity.mic&&
  identity.currency===instrument.currency&&typeof identity.provider==='string'&&!!identity.provider&&
  Number.isFinite(Date.parse(identity.valid_from))&&Date.parse(identity.valid_from)<=Date.parse(asOf)&&
  (identity.valid_to===null||Number.isFinite(Date.parse(identity.valid_to))&&Date.parse(identity.valid_to)>Date.parse(asOf));
 const barProvenanceComplete=bars.length>0&&bars.every(x=>x.source==='MKD'&&
  ['valid','staged_unverified'].includes(x.qualityStatus)&&
  typeof x.provider==='string'&&!!x.provider&&Number.isInteger(x.revision)&&x.revision>0&&
  typeof x.publishedAt==='string'&&Number.isFinite(Date.parse(x.publishedAt))&&
  typeof x.firstAvailableAt==='string'&&Number.isFinite(Date.parse(x.firstAvailableAt))&&
  typeof x.observedAt==='string'&&Number.isFinite(Date.parse(x.observedAt))&&
  (x.qualityStatus!=='staged_unverified'||stagedTimestampOrderIsValid(x))&&
  x.currency===instrument.currency&&(x.qualityStatus==='valid'||x.paperEligible===false));
 const identityForMode=dataMode==='paper'?paperIdentityValid:identityHistoryValid;
 const paperDataTraceable=identityValid&&identityForMode&&barProvenanceComplete;
 const traceBlock=!identityValid?'MKD_INSTRUMENT_IDENTITY_UNAVAILABLE':
  !identityForMode?(dataMode==='paper'?'MKD_IDENTITY_NOT_ACTIVE_AT_AS_OF':'IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY'):
  !barProvenanceComplete?'PAPER_PROVENANCE_INCOMPLETE':null;
 return {instrument,identity:observations.instrumentIdentity??resolved.identity,source:'MKD',provider:observations.provider,
  qualityStatus:observations.qualityStatus,bars,coverage:{barCount:bars.length,
   firstDay:bars[0]?.day??null,lastDay:bars.at(-1)?.day??null},
  provenance:{observedAt:bars.at(-1)?.observedAt??null,
   publishedAt:bars.at(-1)?.publishedAt??null,revision:bars.at(-1)?.revision??null},
  dataQualified:dataMode==='certified'&&observations.verified===true&&observations.qualityStatus==='valid',
  identityValid,identityHistoryValid,paperIdentityValid,
  identity:observations.instrumentIdentity??resolved.identity,
  paperDataTraceable,
  paperEligible:false,executionAuthorized:false,eligible:false,
  exclusionReason:dataMode==='certified'
   ?(bars.length?traceBlock:'NO_QUALIFIED_BARS')
   :dataMode==='paper'?(bars.length?null:'NO_OBSERVATIONS')
   :(bars.length?traceBlock:'NO_QUALIFIED_OBSERVATIONS'),
  blockedReasons:[
   ...(identityValid&&!identityForMode?[dataMode==='paper'?'MKD_IDENTITY_NOT_ACTIVE_AT_AS_OF':'IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY']:[]),
   ...bars.flatMap(x=>x.blockedReasons??[])
  ],warning:observations.warning};
}

/** Full-universe read-only MKD scan. Every local instrument remains visible, including exclusions. */
export async function scanMkdUniverse({instruments,baseUrl,asOf,start,end,fetchImpl=fetch,now=Date.now(),concurrency=12,
 dataMode='research',includeBars=false,expectedSessionsByMic=null}){
 if(!Array.isArray(instruments)||!Number.isInteger(concurrency)||concurrency<1||concurrency>32)
  throw new Error('Invalid MKD universe scan inputs');
 if(!['research','certified','paper'].includes(dataMode)||includeBars&&dataMode==='research')
  throw new Error('Invalid MKD scan data mode');
 if(!['EUR','USD'].every(currency=>instruments.every(x=>['EUR','USD'].includes(x.currency))))
  throw new Error('Only EUR/USD universe instruments are supported');
 const benchmarkAssets={};
 for(const currency of ['EUR','USD']){
  if(!instruments.some(x=>x.currency===currency))continue;
  const benchmark=BENCHMARKS[currency];
  try{
   const resolution=await fetchMkdInstrument({baseUrl,symbol:benchmark.symbol,mic:benchmark.mic,asOf,fetchImpl,now});
   benchmarkAssets[currency]=dataMode==='certified'
    ?await fetchMkdBars({baseUrl,symbol:benchmark.symbol,mic:benchmark.mic,start,end,asOf,
      provider:'yahoo',fetchImpl,now})
    :await fetchMkdObservations({baseUrl,symbol:benchmark.symbol,mic:benchmark.mic,
      start,end,asOf,fetchImpl,now});
   if(benchmarkAssets[currency].currency!==resolution.currency)throw new Error('Benchmark currency mismatch');
  }catch(error){benchmarkAssets[currency]={bars:[],qualityStatus:'unavailable',error:String(error?.message??error)};}
 }
 const results=new Array(instruments.length);let next=0;
 async function worker(){
  while(true){
   const index=next++;if(index>=instruments.length)return;
   const instrument=instruments[index];
   try{
    const asset=await loadAsset({instrument,baseUrl,start,end,asOf,fetchImpl,now,dataMode});
    const bench=benchmarkAssets[instrument.currency];
    const bars=asset.bars??[];
    const scan=scanWeinstein(bars,{asOf:asOf.slice(0,10),benchmarkDaily:bench?.bars??[]});
    const explanation=explainSetup({...scan,lastClose:scan.lastCompletedClose});
    const watch=assessWatch(bars,scan,{asOf:asOf.slice(0,10)});
    const assetCalendar=resolvedCalendar(expectedSessionsByMic,asset.identity?.mic,start,end,asOf);
    const benchmarkCalendar=resolvedCalendar(expectedSessionsByMic,BENCHMARKS[instrument.currency]?.mic,start,end,asOf);
    const sessionsMatch=!['certified','paper'].includes(dataMode)||
      (assetCalendar.available&&benchmarkCalendar.available&&(dataMode==='paper'
       ?samePaperWindowDays(assetCalendar.days,bars,asOf)&&
        samePaperWindowDays(benchmarkCalendar.days,bench?.bars??[],asOf)
       :sameDays(assetCalendar.days,bars)&&sameDays(benchmarkCalendar.days,bench?.bars??[])));
    const lastDay=bars.at(-1)?.day??null;
    // Freshness uses the last expected session for this MIC, not a fixed
    // number of calendar days or another exchange's benchmark schedule.
    const fresh=!['certified','paper'].includes(dataMode)||
      (assetCalendar.available&&lastDay===assetCalendar.days.at(-1)&&lastDay<=asOf.slice(0,10));
    const paperTrace=asset.paperDataTraceable===true&&!!bench?.instrumentIdentity&&bench?.bars?.length>0&&
     bench.bars.every(x=>x.source==='MKD'&&typeof x.provider==='string'&&!!x.provider&&
      Number.isInteger(x.revision)&&x.revision>0&&typeof x.publishedAt==='string'&&
      Number.isFinite(Date.parse(x.publishedAt))&&typeof x.firstAvailableAt==='string'&&
      Number.isFinite(Date.parse(x.firstAvailableAt))&&typeof x.observedAt==='string'&&
      Number.isFinite(Date.parse(x.observedAt))&&
      (x.qualityStatus!=='staged_unverified'||stagedTimestampOrderIsValid(x))&&
      ['valid','staged_unverified'].includes(x.qualityStatus));
    const paperHistoryDepthReady=dataMode!=='paper'||Number.isInteger(scan.weeks)&&scan.weeks>=52;
    const blocked=asset.exclusionReason??(!bench?.bars?.length?'BENCHMARK_UNAVAILABLE':
      dataMode==='certified'&&asset.identityHistoryValid!==true?'IDENTITY_VALIDITY_DOES_NOT_COVER_FULL_HISTORY':
      dataMode==='paper'&&asset.paperIdentityValid!==true?'MKD_IDENTITY_NOT_ACTIVE_AT_AS_OF':
      dataMode==='certified'&&bench.qualityStatus!=='valid'?'BENCHMARK_NOT_CERTIFIED':
      dataMode==='paper'&&!paperTrace?'PAPER_PROVENANCE_UNTRACEABLE':
      dataMode==='paper'&&!paperHistoryDepthReady?'PAPER_HISTORY_BELOW_52_WEEKS':
      ['certified','paper'].includes(dataMode)&&(!assetCalendar.available||!benchmarkCalendar.available)?'SESSION_CALENDAR_UNAVAILABLE':
      ['certified','paper'].includes(dataMode)&&!fresh?'DATA_STALE_OR_FUTURE':
      ['certified','paper'].includes(dataMode)&&!sessionsMatch?'SESSION_COVERAGE_MISMATCH':null);
    const signalEligible=blocked===null&&explanation.eligible===true;
    results[index]={id:instrument.id??instrument.symbol,symbol:instrument.symbol,name:instrument.name,currency:instrument.currency,
     source:asset.source,provider:asset.provider??null,providerAvailable:asset.providerAvailable??false,
     mic:asset.identity?.mic??null,
     instrumentId:asset.identity?.instrumentId??asset.identity?.instrument_id??null,
     identityValid:asset.identityValid===true,instrumentIdentity:asset.identityValid?asset.identity:null,
     identityHistoryValid:asset.identityHistoryValid===true,paperIdentityValid:asset.paperIdentityValid===true,
     qualityStatus:asset.qualityStatus??'unavailable',
     coverage:asset.coverage??{barCount:0,firstDay:null,lastDay:null},provenance:asset.provenance??null,
     last:bars.at(-1)?{day:bars.at(-1).day,close:bars.at(-1).close}:null,
     ...scan,...explanation,...watch,
     signal:blocked??explanation.signal,stage:blocked?'DATA_UNAVAILABLE':explanation.stage,
     reasons:blocked?[...new Set([blocked,...(asset.blockedReasons??[]),...(asset.errors??[])])]:explanation.reasons,
     eligible:['certified','paper'].includes(dataMode)&&signalEligible,
     paperEligible:['certified','paper'].includes(dataMode)&&signalEligible&&
      (dataMode==='certified'?asset.dataQualified===true&&paperTrace:paperTrace),
     executionAuthorized:false,
     exclusionReason:blocked??(!explanation.eligible?'NO_CONFIRMED_WEINSTEIN_SIGNAL':null),
     dataQualified:asset.dataQualified===true&&fresh,sessionCoverageComplete:sessionsMatch,
     paperDataTraceable:paperTrace,dataFresh:fresh,expectedLatestSession:assetCalendar.days.at(-1)??null,
     financialDataStatus:asset.qualityStatus??'unavailable',
     paperWarning:dataMode==='paper'?'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY':null,
     ...(includeBars?{bars}:{}),
     provenanceComplete:bars.length>0&&bars.every(x=>x.provenanceComplete===true)};
   }catch(error){results[index]={id:instrument.id??instrument.symbol,symbol:instrument.symbol,name:instrument.name,currency:instrument.currency,
    source:'MKD',qualityStatus:'unavailable',eligible:false,paperEligible:false,executionAuthorized:false,
    signal:'MKD_SCAN_ERROR',stage:'DATA_UNAVAILABLE',reasons:[String(error?.message??error)]};}
  }
 }
 await Promise.all(Array.from({length:Math.min(concurrency,instruments.length)},worker));
 results.sort((a,b)=>(a.stageRank??99)-(b.stageRank??99)||(b.setupScore??0)-(a.setupScore??0)||a.symbol.localeCompare(b.symbol));
 const counts={total:results.length,eligible:results.filter(x=>x.eligible).length,
  excluded:results.filter(x=>!x.eligible).length,byReason:{}};
 for(const row of results)for(const reason of row.reasons??[])
  counts.byReason[reason]=(counts.byReason[reason]??0)+1;
 const paperMode=['certified','paper'].includes(dataMode);
 const certified=dataMode==='certified';
 const benchmarksReady=paperMode&&['EUR','USD'].filter(currency=>instruments.some(x=>x.currency===currency))
  .every(currency=>{
   const b=benchmarkAssets[currency];
   if(!b?.bars?.length)return false;
   const calendar=resolvedCalendar(expectedSessionsByMic,BENCHMARKS[currency].mic,start,end,asOf);
   const complete=calendar.available&&(dataMode==='paper'
    ?samePaperWindowDays(calendar.days,b.bars,asOf):sameDays(calendar.days,b.bars));
   const enoughWeeks=!certified&&scanWeinstein(b.bars,{asOf:asOf.slice(0,10)}).weeks>=52;
   if(certified)return complete&&!!b.instrumentIdentity&&b.qualityStatus==='valid'&&b.bars.every(x=>typeof x.observedAt==='string');
   return complete&&enoughWeeks&&!!b.instrumentIdentity&&b.bars.every(x=>x.source==='MKD'&&typeof x.provider==='string'&&!!x.provider&&
    Number.isInteger(x.revision)&&x.revision>0&&typeof x.publishedAt==='string'&&
    Number.isFinite(Date.parse(x.publishedAt))&&typeof x.firstAvailableAt==='string'&&
    Number.isFinite(Date.parse(x.firstAvailableAt))&&typeof x.observedAt==='string'&&
    Number.isFinite(Date.parse(x.observedAt))&&
    (x.qualityStatus!=='staged_unverified'||stagedTimestampOrderIsValid(x))&&
    ['valid','staged_unverified'].includes(x.qualityStatus));
  });
 const paperBlockReasons=[...new Set([
  ...(benchmarksReady?[]:['BENCHMARK_QUALITY_PROVENANCE_OR_MIC_CALENDAR_INCOMPLETE']),
  ...results.filter(x=>x.paperEligible!==true).flatMap(x=>x.reasons??[])
 ])];
 return {mode:paperMode?'PAPER_CANDIDATES':'RESEARCH_ONLY',dataMode:certified?'MKD_CERTIFIED':dataMode==='paper'?'MKD_STAGED_PAPER':'MKD_RESEARCH',
  source:'MKD_VERSIONED_READ_ONLY',asOf,start,end,
  executionAuthorized:false,paperEligible:paperMode&&benchmarksReady,
  paperBlockReasons,
  certified,
  paperWarning:dataMode==='paper'?'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY':null,
  backtestEligible:certified&&results.every(x=>x.dataQualified===true),counts,
  benchmarks:Object.fromEntries(Object.entries(benchmarkAssets).map(([currency,x])=>{
   const mic=BENCHMARKS[currency].mic;
   const calendar=resolvedCalendar(expectedSessionsByMic,mic,start,end,asOf);
   const complete=calendar.available&&(dataMode==='paper'
    ?samePaperWindowDays(calendar.days,x.bars??[],asOf):sameDays(calendar.days,x.bars??[]));
   return [currency,{symbol:BENCHMARKS[currency].symbol,mic,
    instrumentId:x.instrumentId??null,identityValid:!!x.instrumentIdentity,
    qualityStatus:x.qualityStatus??'unavailable',provider:x.provider??null,
    provenanceComplete:(x.bars??[]).length>0&&(x.bars??[]).every(bar=>
     typeof bar.provider==='string'&&Number.isInteger(bar.revision)&&
     typeof bar.publishedAt==='string'&&typeof bar.firstAvailableAt==='string'&&
     typeof bar.observedAt==='string'),
    sessionCoverageComplete:complete,
    expectedLatestSession:calendar.days.at(-1)??null,
    dataFresh:complete&&x.bars?.at(-1)?.day===calendar.days.at(-1),
    latest:x.bars?.at(-1)?.day??null,barCount:x.bars?.length??0,error:x.error??null}];
  })),results};
}
