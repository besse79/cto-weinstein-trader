import {readMkdScanDisplay} from '../../../src/mkd-scan-display.mjs';
import {parisClock} from '../../../src/market-collection-plan.mjs';
import {pool} from '../../../lib/db';
import {scanWeinstein} from '../../../src/weinstein.mjs';
import {explainSetup} from '../../../src/weinstein-explain.mjs';
import {fetchMkdObservations,fetchMkdObservationBars} from '../../../src/mkd-readonly.mjs';
import {fetchMkdLegacy} from '../../../src/mkd-legacy-adapter.mjs';
import {assessWatch} from '../../../src/weinstein-watch.mjs';
import {scanMkdUniverse} from '../../../src/mkd-universe.mjs';
export const dynamic='force-dynamic';
const mkdSnapshotCache=new Map<string,{expiresAt:number,promise:Promise<any>}>();

const BENCHMARK_BY_CURRENCY:Record<string,string>={EUR:'EXSA.DE',USD:'SPY'};
const BENCHMARK_MIC:Record<string,string>={EUR:'XETR',USD:'ARCX'};
const EXCLUDED_SYMBOLS=['KESKOBU0126.HE','VSURE.ST','VYLR'];
const BAR_SQL="SELECT day::text AS day,open::float8 AS open,high::float8 AS high,low::float8 AS low,close::float8 AS close,volume::int AS volume FROM candles WHERE instrument_id=$1 AND day<=CURRENT_DATE ORDER BY day";
const BATCH_SQL="SELECT instrument_id,day::text AS day,open::float8 AS open,high::float8 AS high,low::float8 AS low,close::float8 AS close,volume::int AS volume FROM candles WHERE instrument_id=ANY($1::bigint[]) AND day<=CURRENT_DATE ORDER BY instrument_id,day";
const MAX_ASSETS_PER_READ=24; // Limit heap, avoid 1,100 sequential SQL requests.

export async function GET(request:Request){
 try{
  // Keep rejected symbols visible in the MKD research inventory.
  // The local scanner retains its established exclusions.
  const currency=new URL(request.url).searchParams.get('currency');
  if(currency!==null&&!['EUR','USD'].includes(currency))
   return Response.json({error:'Unsupported currency filter'},{status:400});
  const now=new Date(),asOf=parisClock(now).day;
  const mkdEnabled=process.env.MKD_READ_ONLY_ENABLED==='true';
  if(mkdEnabled&&new URL(request.url).searchParams.get('snapshot')==='latest'){
   const report=await readMkdScanDisplay(pool,currency??'');
   return Response.json(report,{headers:{'Cache-Control':'no-store'}});
  }
  const excluded=mkdEnabled?[]:EXCLUDED_SYMBOLS;
  const all=(await pool.query(
   currency?"SELECT id,symbol,name,currency FROM instruments WHERE currency=$1 AND NOT (symbol = ANY($2::text[])) ORDER BY symbol":
   "SELECT id,symbol,name,currency FROM instruments WHERE currency IN ('EUR','USD') AND NOT (symbol = ANY($1::text[])) ORDER BY symbol",
   currency?[currency,excluded]:[excluded])).rows;
  const start=new Date(now.getTime()-730*86400000).toISOString().slice(0,10);
  const utcDay=now.toISOString().slice(0,10);
  const observationEnd=new Date(Date.parse(utcDay)-86400000).toISOString().slice(0,10);
  const baseUrl=process.env.MKD_API_URL;
  if(mkdEnabled){
   const cacheKey=currency??'all',cached=mkdSnapshotCache.get(cacheKey);
   let snapshot;
   if(cached&&cached.expiresAt>Date.now())snapshot=await cached.promise;
   else{
    const promise=scanMkdUniverse({instruments:all.map((i:{id:number,symbol:string,name:string,currency:string})=>({
     id:i.id,symbol:i.symbol,name:i.name,currency:i.currency})),baseUrl,
     start:new Date(now.getTime()-1095*86400000).toISOString().slice(0,10),
     end:observationEnd,asOf:now.toISOString(),now:now.getTime(),concurrency:12});
    mkdSnapshotCache.set(cacheKey,{expiresAt:Date.now()+5*60_000,promise});
    try{snapshot=await promise}catch(error){mkdSnapshotCache.delete(cacheKey);throw error;}
   }
   return Response.json({...snapshot,benchmarkByCurrency:BENCHMARK_BY_CURRENCY,
    note:'Univers scanné via les seuls endpoints MKD versionnés en lecture seule. Les observations staged sans fournisseur ni published_at restent exclues du PAPER; aucun fallback legacy et aucun ordre courtier.'},
    {headers:{'Cache-Control':'no-store'}});
  }
  async function loadMkd(instrument:{symbol:string,currency:string},mic?:string){
   const series=await fetchMkdLegacy(instrument.symbol,{start,end:asOf,baseUrl});
   if(series.currency!==instrument.currency)throw Error('MKD currency mismatch');
   const last=series.items.at(-1)?.day;
   const observationStart=last?new Date(Date.parse(last)+86400000).toISOString().slice(0,10):start;
   if(observationStart>observationEnd)return {bars:series.items,observations:0,observationError:null};
   const range={baseUrl,start:observationStart,end:observationEnd,asOf:now.toISOString()};
   try{
    const observed=mic?await fetchMkdObservations({...range,symbol:instrument.symbol,mic}):null;
    if(observed&&observed.currency!==instrument.currency)throw Error('MKD benchmark currency mismatch');
    const bars=observed?.bars??await fetchMkdObservationBars({...range,instrumentId:series.instrumentId,currency:instrument.currency});
    return {bars:[...series.items,...bars],observations:bars.length,observationError:null};
   }catch(e){
    return {bars:series.items,observations:0,observationError:String(e)};
   }
  }
  const benchmarks=new Map<string,Awaited<ReturnType<typeof loadMkd>>['bars']>();
  for(const [benchmarkCurrency,symbol] of Object.entries(BENCHMARK_BY_CURRENCY)){
   if(currency!==null&&
      benchmarkCurrency!==currency)continue;
   const reference=all.find(i=>i.symbol===symbol&&i.currency===benchmarkCurrency);
   if(mkdEnabled){
    try{
     const reference=await loadMkd({symbol,currency:benchmarkCurrency},BENCHMARK_MIC[benchmarkCurrency]);
     if(reference.observationError)console.warn('MKD benchmark observations unavailable',symbol,reference.observationError);
     benchmarks.set(benchmarkCurrency,reference.bars);
    }
    catch(e){console.warn('MKD benchmark unavailable',symbol,String(e));}
   }else if(reference){
    benchmarks.set(benchmarkCurrency,(await pool.query(BAR_SQL,[reference.id])).rows);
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
   let sourceError=null, observationError=null, observations=0;
   const blocked=mkdEnabled&&EXCLUDED_SYMBOLS.includes(i.symbol);
   if(mkdEnabled&&!blocked){
    try{
     const series=await loadMkd(i);
     data=series.bars;
     observations=series.observations;
     observationError=series.observationError;
    }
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
   const status=blocked?'SOURCE_POLICY_BLOCKED':sourceError?'MKD_UNAVAILABLE':!last?'NO_DATA':stale?'STALE_DATA':noBenchmark?'NO_BENCHMARK':staleBenchmark?'STALE_BENCHMARK':null;
   const watch=status?null:assessWatch(data,scan,{asOf});
   results.push({
    id:i.id,symbol:i.symbol,name:i.name,currency:i.currency,
    last:last?{day:last.day,close:last.close}:null,
    ...scan,...explain,benchmark:benchmark??null,
    ...(watch??{watchScore:null,watchStatus:'UNAVAILABLE',watchReasons:[],currentResistance:null,distanceToResistancePct:null,provisional:false,latestDaily:null,lastCompletedWeek:null}),
    eligible:!mkdEnabled&&!!explain.eligible&&!status,
    ...(mkdEnabled?{source:blocked?null:observations?'MKD_OBSERVED_WITH_LEGACY':'MKD_LEGACY_NON_PIT',paperEligible:false,executionAuthorized:false,sourceError,observationError}:{}),
    stage:status?'DATA_UNAVAILABLE':explain.stage,
    stageRank:status?99:explain.stageRank,
    setupScore:status?0:explain.setupScore,
    signal:status??explain.signal,
    reasons:status?[status==='SOURCE_POLICY_BLOCKED'?'Instrument bloqué par le contrôle de provenance':status==='MKD_UNAVAILABLE'?'Historique MKD indisponible':status==='NO_DATA'?'Aucun historique importé':
      status==='STALE_DATA'?'Cours du titre périmé':
      status==='NO_BENCHMARK'?'Benchmark absent':'Benchmark périmé']:explain.reasons
   });
   }));
  }
  results.sort((a,b)=>a.stageRank-b.stageRank || b.setupScore-a.setupScore || a.symbol.localeCompare(b.symbol));
  return Response.json({asOf,benchmarkByCurrency:BENCHMARK_BY_CURRENCY,results,
   ...(mkdEnabled?{source:'MKD_RESEARCH',executionAuthorized:false,benchmarkLastDay:Object.fromEntries([...benchmarks].map(([key,bars])=>[key,bars.at(-1)?.day??null]))}:{}),
   note:'Weekly Weinstein signals use completed ISO weeks and same-currency benchmarks. No broker orders.'});
 }catch(e){return Response.json({error:'Scanner unavailable',detail:String(e)},{status:503})}
}
