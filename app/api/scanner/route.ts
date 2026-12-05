import {parisClock} from '../../../src/market-collection-plan.mjs';
import {pool} from '../../../lib/db';
import {scanWeinstein} from '../../../src/weinstein.mjs';
import {explainSetup} from '../../../src/weinstein-explain.mjs';
import {fetchMkdLegacy} from '../../../src/mkd-legacy-adapter.mjs';
import {assessWatch} from '../../../src/weinstein-watch.mjs';
export const dynamic='force-dynamic';

const BENCHMARK_BY_CURRENCY:Record<string,string>={EUR:'EXSA.DE',USD:'SPY'};
const EXCLUDED_SYMBOLS=['KESKOBU0126.HE','VSURE.ST','VYLR'];
const BAR_SQL="SELECT day::text AS day,open::float8 AS open,high::float8 AS high,low::float8 AS low,close::float8 AS close,volume::int AS volume FROM candles WHERE instrument_id=$1 AND day<=CURRENT_DATE ORDER BY day";
const BATCH_SQL="SELECT instrument_id,day::text AS day,open::float8 AS open,high::float8 AS high,low::float8 AS low,close::float8 AS close,volume::int AS volume FROM candles WHERE instrument_id=ANY($1::bigint[]) AND day<=CURRENT_DATE ORDER BY instrument_id,day";
const MAX_ASSETS_PER_READ=24; // Limit heap, avoid 1,100 sequential SQL requests.

export async function GET(request?:Request){
 try{
  // The complete scanner still covers all stored instruments by default.
  // PAPER EUR calls scope it to only actionable EUR securities; this does
  // not alter any Weinstein stage/stop/risk criterion.
  const currency=request?new URL(request.url).searchParams.get('currency'):null;
  if(currency!==null&&!['EUR','USD'].includes(currency))
   return Response.json({error:'Unsupported currency filter'},{status:400});
  const now=new Date(),asOf=parisClock(now).day;
  const all=(await pool.query(
   currency?"SELECT id,symbol,name,currency FROM instruments WHERE currency=$1 AND NOT (symbol = ANY($2::text[])) ORDER BY symbol":
   "SELECT id,symbol,name,currency FROM instruments WHERE currency IN ('EUR','USD') AND NOT (symbol = ANY($1::text[])) ORDER BY symbol",
   currency?[currency,EXCLUDED_SYMBOLS]:[EXCLUDED_SYMBOLS])).rows;
  const mkdEnabled=process.env.MKD_READ_ONLY_ENABLED==='true';
  const start=new Date(now.getTime()-730*86400000).toISOString().slice(0,10);
  async function loadMkd(instrument:{symbol:string,currency:string}){
   const series=await fetchMkdLegacy(instrument.symbol,{start,end:asOf,baseUrl:process.env.MKD_API_URL});
   if(series.currency!==instrument.currency)throw Error('MKD currency mismatch');
   return series.items;
  }
  const benchmarks=new Map<string,Awaited<ReturnType<typeof loadMkd>>>();
  for(const [currency,symbol] of Object.entries(BENCHMARK_BY_CURRENCY)){
   if(request&&new URL(request.url).searchParams.get('currency')!==null&&
      new URL(request.url).searchParams.get('currency')!==currency)continue;
   const reference=all.find(i=>i.symbol===symbol&&i.currency===currency);
   if(mkdEnabled){
    try{benchmarks.set(currency,await loadMkd({symbol,currency}));}
    catch(e){console.warn('MKD benchmark unavailable',symbol,String(e));}
   }else if(reference){
    benchmarks.set(currency,(await pool.query(BAR_SQL,[reference.id])).rows);
   }
  }
  const results:Array<Record<string,unknown> & {stageRank:number,setupScore:number,symbol:string}>=[];
  const benchmarkSymbols=new Set(Object.values(BENCHMARK_BY_CURRENCY));
  const target=all.filter(i=>!benchmarkSymbols.has(i.symbol));
  // At 1,100 instruments one query per ticker would make the scanner
  // unusable. Read at most 24 assets of OHLCV into memory at once.
  for(let offset=0;offset<target.length;offset+=MAX_ASSETS_PER_READ){
   const batch=target.slice(offset,offset+MAX_ASSETS_PER_READ);
   const candles=mkdEnabled?[]:(await pool.query(BATCH_SQL,[batch.map(i=>i.id)])).rows;
   const grouped=new Map<number,typeof candles>();
   for(const candle of candles){
    const id=Number(candle.instrument_id);
    if(!grouped.has(id))grouped.set(id,[]);
    grouped.get(id)!.push(candle);
   }
   await Promise.all(batch.map(async i=>{
   let data=grouped.get(Number(i.id))??[];
   let sourceError=null;
   if(mkdEnabled){
    try{data=await loadMkd(i);}
    catch(e){sourceError=String(e);}
   }
   const last=data.at(-1);
   const benchmark=BENCHMARK_BY_CURRENCY[i.currency];
   const comparison=benchmarks.get(i.currency);
   const scan=scanWeinstein(data,{asOf,benchmarkDaily:comparison??[]});
   const lag=last?(now.getTime()-Date.parse(last.day+'T12:00:00Z'))/86400000:Infinity;
   const stale=lag>10;
   const benchmarkLast=comparison?.at(-1) as {day?:string}|undefined;
   const benchmarkLag=benchmarkLast?.day?(now.getTime()-Date.parse(benchmarkLast.day+'T12:00:00Z'))/86400000:Infinity;
   const noBenchmark=!comparison?.length;
   const staleBenchmark=benchmarkLag>10;
   const explain=explainSetup({...scan,lastClose:scan.lastCompletedClose});
   const status=sourceError?'MKD_UNAVAILABLE':!last?'NO_DATA':stale?'STALE_DATA':noBenchmark?'NO_BENCHMARK':staleBenchmark?'STALE_BENCHMARK':null;
   const watch=status?null:assessWatch(data,scan,{asOf});
   results.push({
    id:i.id,symbol:i.symbol,name:i.name,currency:i.currency,
    last:last?{day:last.day,close:last.close}:null,
    ...scan,...explain,benchmark:benchmark??null,
    ...(watch??{watchScore:null,watchStatus:'UNAVAILABLE',watchReasons:[],currentResistance:null,distanceToResistancePct:null,provisional:false,latestDaily:null,lastCompletedWeek:null}),
    eligible:!mkdEnabled&&!!explain.eligible&&!status,
    ...(mkdEnabled?{source:'MKD_LEGACY_NON_PIT',paperEligible:false,executionAuthorized:false,sourceError}:{}),
    stage:status?'DATA_UNAVAILABLE':explain.stage,
    stageRank:status?99:explain.stageRank,
    setupScore:status?0:explain.setupScore,
    signal:status??explain.signal,
    reasons:status?[status==='MKD_UNAVAILABLE'?'Historique MKD indisponible':status==='NO_DATA'?'Aucun historique importé':
      status==='STALE_DATA'?'Cours du titre périmé':
      status==='NO_BENCHMARK'?'Benchmark absent':'Benchmark périmé']:explain.reasons
   });
   }));
  }
  results.sort((a,b)=>a.stageRank-b.stageRank || b.setupScore-a.setupScore || a.symbol.localeCompare(b.symbol));
  return Response.json({asOf,benchmarkByCurrency:BENCHMARK_BY_CURRENCY,results,
   ...(mkdEnabled?{source:'MKD_LEGACY_NON_PIT',executionAuthorized:false,benchmarkLastDay:Object.fromEntries([...benchmarks].map(([key,bars])=>[key,bars.at(-1)?.day??null]))}:{}),
   note:'Weekly Weinstein signals use completed ISO weeks and same-currency benchmarks. No broker orders.'});
 }catch(e){return Response.json({error:'Scanner unavailable',detail:String(e)},{status:503})}
}
