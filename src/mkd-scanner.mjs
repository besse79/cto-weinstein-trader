import {fetchMkdBars,fetchMkdObservations} from './mkd-readonly.mjs';
import {scanWeinstein} from './weinstein.mjs';
import {explainSetup} from './weinstein-explain.mjs';
import {assessWatch} from './weinstein-watch.mjs';

/** Isolated research scan; never authorizes paper entries or broker orders. */
export async function scanMkdResearch({symbol,mic,benchmarkSymbol,benchmarkMic,start,end,asOf,observed=false,...options}){
 const read=observed?fetchMkdObservations:fetchMkdBars;
 const [asset,benchmark]=await Promise.all([
  read({...options,symbol,mic,start,end,asOf}),
  read({...options,symbol:benchmarkSymbol,mic:benchmarkMic,start,end,asOf})
 ]);
 if(asset.currency!==benchmark.currency)throw Error('Benchmark currency mismatch');
 const scan=scanWeinstein(asset.bars,{asOf:asOf.slice(0,10),benchmarkDaily:benchmark.bars});
 const day=asOf.slice(0,10);
 const age=bar=>(Date.parse(day+'T12:00:00Z')-Date.parse(bar.day+'T12:00:00Z'))/86400000;
 const status=age(asset.bars.at(-1))>10?'STALE_DATA':
  age(benchmark.bars.at(-1))>10?'STALE_BENCHMARK':null;
 const explanation=explainSetup({...scan,lastClose:scan.lastCompletedClose});
 const watch=status?{watchScore:null,watchStatus:'UNAVAILABLE',watchReasons:[]}:assessWatch(asset.bars,scan,{asOf:day});
 return {mode:'RESEARCH_ONLY',source:asset.source,verified:asset.verified,
  paperEligible:false,executionAuthorized:false,backtestEligible:false,
  asOf,symbol,mic,currency:asset.currency,benchmark:benchmarkSymbol,
  benchmarkLastDay:benchmark.bars.at(-1)?.day??null,
  result:{symbol,mic,currency:asset.currency,last:asset.bars.at(-1)?{day:asset.bars.at(-1).day,close:asset.bars.at(-1).close}:null,
   ...scan,...explanation,...watch,...(status?{eligible:false,signal:status,stage:'DATA_UNAVAILABLE',stageRank:99,setupScore:0,reasons:[status]}:{}),paperEligible:false}};
}
