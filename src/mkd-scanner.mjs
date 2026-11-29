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
 const explanation=explainSetup({...scan,lastClose:scan.lastCompletedClose});
 const watch=assessWatch(asset.bars,scan,{asOf:asOf.slice(0,10)});
 return {mode:'RESEARCH_ONLY',source:asset.source,verified:asset.verified,
  paperEligible:false,executionAuthorized:false,backtestEligible:false,
  asOf,symbol,mic,currency:asset.currency,benchmark:benchmarkSymbol,
  benchmarkLastDay:benchmark.bars.at(-1)?.day??null,
  result:{symbol,mic,currency:asset.currency,last:asset.bars.at(-1)?{day:asset.bars.at(-1).day,close:asset.bars.at(-1).close}:null,
   ...scan,...explanation,...watch,paperEligible:false}};
}
