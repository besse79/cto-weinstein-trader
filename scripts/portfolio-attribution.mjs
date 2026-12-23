import {attributePortfolio} from '../src/portfolio-attribution.mjs';
import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {validateResearchBenchmark} from '../src/exsa-research.mjs';
import {backtestWeinsteinPortfolio as simulate} from '../src/weinstein-portfolio.mjs';
import {portfolioWindows} from '../src/portfolio-windows.mjs';
const [file,hash]=process.argv.slice(2);assert.match(hash,/^[0-9a-f]{64}$/);
const raw=gunzipSync(read(file),{maxOutputLength:128*1024*1024});
assert.equal(createHash('sha256').update(raw).digest('hex'),hash);
const data=JSON.parse(raw);
assert.equal(data.researchOnly,true);
assert.equal(data.source,'MKD/yahoo');assert.ok(Date.parse(data.observedAt)<=Date.now());
assert.match(data.latest,/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
validateResearchBenchmark(data.benchmark,data.latest,data.observedAt);
const assets=data.assets.filter(a=>a.daily.length>=250&&Date.parse(data.latest)-Date.parse(a.daily.at(-1).day)<=9*86400000&&a.daily.at(-1).day<=data.latest);
assert.ok(assets.length>0&&assets.length<=750);
assert.ok(assets.every(a=>a.currency==='EUR'&&a.daily.every(b=>b.day<=data.latest)));
assert.equal(new Set(assets.map(a=>a.id)).size,assets.length);
const benchmarkDaily=data.benchmark.daily;
const results=[];
for(const fractional of [true,false])for(const scale of [1,2]){
 const options={initialCash:500,fractional,holdWeeks:12,fee:scale*.5,slippageFraction:.001*scale};
 const run=simulate(assets,benchmarkDaily,{...options,asOf:data.observedAt.slice(0,10)});
 const curve=run.equityCurve;
 const folds=[];
 for(let i=3;i>=0;i--){
  const end=curve.length-1-i*13;
  if(end<13)continue;
  const start=curve[end-13].week;
  const cutoff=new Date(Date.parse(start)+7*86400000).toISOString().slice(0,10);
  const clipped=assets.map(a=>({...a,daily:a.daily.filter(x=>x.day<cutoff)}));
  const train=simulate(clipped,benchmarkDaily.filter(x=>x.day<cutoff),{...options,asOf:cutoff});
  assert.deepEqual(train.orders,run.orders.filter(x=>x.week<=start));
  assert.deepEqual(train.equityCurve,curve.slice(0,end-12));
  const w=portfolioWindows({...run,equityCurve:curve.slice(0,end+1),benchmarkDaily}).find(x=>x.weeks===13);
  assert(w.available&&w.benchmarkPct!=null);
  folds.push({...w,attribution:attributePortfolio({...run,equityCurve:curve.slice(0,end+1),benchmarkDaily},13)});
 }
 assert.equal(folds.length,4);
 results.push({attribution:attributePortfolio({...run,benchmarkDaily},52),options,folds,weeks:curve.length,symbols:run.symbolsAnalyzed,year:run.windows.find(x=>x.weeks===52)});
}
console.log(JSON.stringify({hash,observedAt:data.observedAt,approved:false,scope:'retrospective EUR only, current constituents, non-PIT, no independent action history, EXSA price comparison',results},null,2));
