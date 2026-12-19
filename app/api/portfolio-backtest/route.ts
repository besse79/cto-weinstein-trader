import {researchAsOf,validateResearchBenchmark} from '../../../src/exsa-research.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {parisClock} from '../../../src/market-collection-plan.mjs';
import {pool} from '../../../lib/db';
import {backtestWeinsteinPortfolio} from '../../../src/weinstein-portfolio.mjs';
export const dynamic='force-dynamic';
const SQL='SELECT day::text AS day,open::float8 AS open,high::float8 AS high,low::float8 AS low,close::float8 AS close,volume::int AS volume FROM candles WHERE instrument_id=$1 AND day<=CURRENT_DATE ORDER BY day';
export async function GET(req:Request){
 try{
  const query=new URL(req.url);
  const holdWeeks=Number(query.searchParams.get('weeks')??12);
  const mode=query.searchParams.get('mode')??'entier';
  const root=process.env.WEINSTEIN_RESEARCH_CACHE;
  if(![4,8,12,26].includes(holdWeeks)||!['fraction','entier'].includes(mode))
   return Response.json({error:'Invalid holding horizon'},{status:400});
  if(root){
   const index=JSON.parse(await readFile(root+'/latest.json','utf8'));
   if(typeof index.sha256!=='string'||!/^[a-f0-9]{64}$/.test(index.sha256))throw Error('Invalid hash');
   const raw=gunzipSync(await readFile(root+'/'+index.sha256+'.json.gz'),{maxOutputLength:160000000});
   if(createHash('sha256').update(raw).digest('hex')!==index.sha256)throw Error('Source changed');
   const data=JSON.parse(raw.toString());
   const now=new Date(),bench=data.benchmark;
   const lag=(day:string)=>(now.getTime()-Date.parse(day+'T12:00:00Z'))/86400000;
   if(data.researchOnly!==true||data.source!=='MKD/yahoo'||index.latest!==data.latest||
     index.observedAt!==data.observedAt||!(Date.parse(data.observedAt)<=Date.now()))throw Error('Invalid benchmark');
   const supplement=validateResearchBenchmark(bench,index.latest,index.observedAt);
   if(!(lag(data.latest)>=0&&lag(data.latest)<=10))
    return Response.json({error:'EUR benchmark stale'},{status:409});
   const asOf=researchAsOf(parisClock(now).day,data.latest);
   const assets=data.assets.filter((a:any)=>a.daily.length>=250&&lag(a.daily.at(-1).day)<=10&&lag(a.daily.at(-1).day)>=0);
   if(!assets.length||assets.length>750)throw Error('No current universe');
   const result=backtestWeinsteinPortfolio(assets,bench.daily,{asOf,holdWeeks,fractional:mode==='fraction'});
   return Response.json({asOf,mode,source:'MKD',supplement,benchmark:'EXSA.DE',latest:data.latest,observedAt:data.observedAt,
     instrumentsAvailable:data.assets.length+Object.keys(data.excluded).length,instrumentsTested:assets.length,
     cacheHash:index.sha256,executionAuthorized:false,historicalOnly:true,quality:'staged_unverified',result,
     note:'Composition rétrospective, opérations sur titres non homologuées.'});
  }
  const instruments=(await pool.query('SELECT id,symbol,name,currency FROM instruments ORDER BY symbol')).rows;
  const bench=instruments.find(i=>i.symbol==='EXSA.DE'&&i.currency==='EUR');
  if(!bench)return Response.json({error:'EUR benchmark not configured'},{status:409});
  const benchmarkDaily=(await pool.query(SQL,[bench.id])).rows;
  if(benchmarkDaily.length<250)return Response.json({error:'EUR benchmark history insufficient'},{status:409});
  const now=new Date(),asOf=parisClock(now).day;
  const lag=(day:string)=>(now.getTime()-Date.parse(day+'T12:00:00Z'))/86400000;
  if(lag(benchmarkDaily.at(-1).day)>10)
   return Response.json({error:'EUR benchmark stale'},{status:409});
  const stocks=instruments.filter(i=>i.currency==='EUR'&&i.symbol!==bench.symbol);
  if(stocks.length>750)return Response.json({error:'Portfolio universe exceeds safety limit'},{status:409});
  // Fetch the EUR universe in ONE bounded query, rather than 500+ serial
  // database round-trips after an index expansion.
  const candles=stocks.length?(await pool.query(
   `SELECT instrument_id,day::text AS day,open::float8 AS open,high::float8 AS high,
     low::float8 AS low,close::float8 AS close,volume::int AS volume
     FROM candles WHERE instrument_id=ANY($1::bigint[]) AND day<=CURRENT_DATE
     ORDER BY instrument_id,day`,[stocks.map(i=>i.id)]
  )).rows:[];
  const byId=new Map<number,typeof candles>();
  for(const c of candles){
   const id=Number(c.instrument_id);
   if(!byId.has(id))byId.set(id,[]);
   byId.get(id)!.push(c);
  }
  const assets=[];
  for(const stock of stocks){
   const daily=byId.get(Number(stock.id))??[];
   // Do not reinterpret old stale quotes as a current trading universe.
   if(!daily.length||lag(daily.at(-1).day)>10)continue;
   assets.push({symbol:stock.symbol,currency:'EUR',daily});
  }
  const result=backtestWeinsteinPortfolio(assets,benchmarkDaily,{asOf,holdWeeks,fractional:mode==='fraction'});
  return Response.json({asOf,mode,executionAuthorized:false,historicalOnly:true,latest:benchmarkDaily.at(-1).day,source:'LOCAL',benchmark:'EXSA.DE',instrumentsAvailable:stocks.length,
    instrumentsTested:assets.length,result,
    note:'Read-only fictional backtest: does not write or trade. Missing/stale instruments excluded.'});
 }catch(e){
  return Response.json({error:'Portfolio simulation unavailable'},{status:503});
 }
}
