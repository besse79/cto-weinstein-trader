import {fetchMkdInstrument,fetchMkdObservations} from './mkd-readonly.mjs';
import {scanWeinstein} from './weinstein.mjs';
import {explainSetup} from './weinstein-explain.mjs';
import {assessWatch} from './weinstein-watch.mjs';

const SUFFIX_MIC={
 '.L':'XLON','.DE':'XETR','.PA':'XPAR','.SW':'XSWX','.ST':'XSTO',
 '.MI':'XMIL','.AS':'XAMS','.MC':'XMAD','.CO':'XCSE','.OL':'XOSL',
 '.HE':'XHEL','.WA':'XWAR','.BR':'XBRU','.VI':'XWBO','.IR':'XDUB','.LS':'XLIS'
};
const US_MICS=['XNAS','XNYS','ARCX','BATS'];
const BENCHMARKS={EUR:{symbol:'EXSA.DE',mic:'XETR'},USD:{symbol:'SPY',mic:'ARCX'}};
const dayMs=86400000;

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

async function loadAsset({instrument,baseUrl,start,end,asOf,fetchImpl,now}){
 const resolved=await resolveMkdIdentity({baseUrl,symbol:instrument.symbol,
  currency:instrument.currency,asOf,fetchImpl,now});
 if(!resolved.ok)return {instrument,source:'MKD',qualityStatus:'unavailable',
  paperEligible:false,executionAuthorized:false,eligible:false,exclusionReason:resolved.reason,
  micCandidates:resolved.candidateMics,errors:resolved.errors??[]};
 let observations;
 try{
  observations=await fetchMkdObservations({baseUrl,symbol:instrument.symbol,
   mic:resolved.identity.mic,start,end,asOf,fetchImpl,now});
 }catch(error){
  return {instrument,identity:resolved.identity,source:'MKD',qualityStatus:'unavailable',
   paperEligible:false,executionAuthorized:false,eligible:false,
   exclusionReason:'MKD_OBSERVATIONS_UNAVAILABLE',errors:[String(error?.message??error)]};
 }
 const bars=observations.bars;
 return {instrument,identity:resolved.identity,source:'MKD',provider:observations.provider,
  qualityStatus:observations.qualityStatus,bars,coverage:{barCount:bars.length,
   firstDay:bars[0]?.day??null,lastDay:bars.at(-1)?.day??null},
  provenance:{observedAt:bars.at(-1)?.observedAt??null,
   publishedAt:bars.at(-1)?.publishedAt??null,revision:bars.at(-1)?.revision??null},
  paperEligible:false,executionAuthorized:false,eligible:false,
  exclusionReason:bars.length?'PAPER_PROVENANCE_INCOMPLETE':'NO_QUALIFIED_OBSERVATIONS',
  blockedReasons:bars.flatMap(x=>x.blockedReasons??[]),warning:observations.warning};
}

/** Full-universe read-only MKD scan. Every local instrument remains visible, including exclusions. */
export async function scanMkdUniverse({instruments,baseUrl,asOf,start,end,fetchImpl=fetch,now=Date.now(),concurrency=12}){
 if(!Array.isArray(instruments)||!Number.isInteger(concurrency)||concurrency<1||concurrency>32)
  throw new Error('Invalid MKD universe scan inputs');
 if(!['EUR','USD'].every(currency=>instruments.every(x=>['EUR','USD'].includes(x.currency))))
  throw new Error('Only EUR/USD universe instruments are supported');
 const benchmarkAssets={};
 for(const currency of ['EUR','USD']){
  if(!instruments.some(x=>x.currency===currency))continue;
  const benchmark=BENCHMARKS[currency];
  try{
   const resolution=await fetchMkdInstrument({baseUrl,symbol:benchmark.symbol,mic:benchmark.mic,asOf,fetchImpl,now});
   benchmarkAssets[currency]=await fetchMkdObservations({baseUrl,symbol:benchmark.symbol,mic:benchmark.mic,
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
    const asset=await loadAsset({instrument,baseUrl,start,end,asOf,fetchImpl,now});
    const bench=benchmarkAssets[instrument.currency];
    const bars=asset.bars??[];
    const scan=scanWeinstein(bars,{asOf:asOf.slice(0,10),benchmarkDaily:bench?.bars??[]});
    const explanation=explainSetup({...scan,lastClose:scan.lastCompletedClose});
    const watch=assessWatch(bars,scan,{asOf:asOf.slice(0,10)});
    const blocked=asset.exclusionReason??(!bench?.bars?.length?'BENCHMARK_UNAVAILABLE':
      bench.qualityStatus!=='valid'?'BENCHMARK_NOT_CERTIFIED':null);
    results[index]={id:instrument.id??instrument.symbol,symbol:instrument.symbol,name:instrument.name,currency:instrument.currency,
     source:asset.source,provider:asset.provider??null,providerAvailable:asset.providerAvailable??false,
     mic:asset.identity?.mic??null,instrumentId:asset.identity?.instrumentId??null,
     qualityStatus:asset.qualityStatus??'unavailable',
     coverage:asset.coverage??{barCount:0,firstDay:null,lastDay:null},provenance:asset.provenance??null,
     last:bars.at(-1)?{day:bars.at(-1).day,close:bars.at(-1).close}:null,
     ...scan,...explanation,...watch,
     signal:blocked??explanation.signal,stage:blocked?'DATA_UNAVAILABLE':explanation.stage,
     reasons:blocked?[blocked,...new Set([...(asset.blockedReasons??[]),...(asset.errors??[])])]:explanation.reasons,
     eligible:false,paperEligible:false,executionAuthorized:false,
     exclusionReason:blocked??asset.exclusionReason??'RESEARCH_ONLY_PROVENANCE'};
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
 return {mode:'RESEARCH_ONLY',source:'MKD_VERSIONED_READ_ONLY',asOf,start,end,
  executionAuthorized:false,paperEligible:false,backtestEligible:false,counts,
  benchmarks:Object.fromEntries(Object.entries(benchmarkAssets).map(([currency,x])=>[currency,{
   symbol:BENCHMARKS[currency].symbol,qualityStatus:x.qualityStatus??'unavailable',
   latest:x.bars?.at(-1)?.day??null,barCount:x.bars?.length??0,error:x.error??null
  }])),results};
}
