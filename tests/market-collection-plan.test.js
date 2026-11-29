import test from 'node:test';
import assert from 'node:assert/strict';
import {parisClock,selectMarketBatches} from '../src/market-collection-plan.mjs';

const rows=[
 {symbol:'EXSA.DE',currency:'EUR',bars:1200,last_day:'2026-11-13'},
 {symbol:'SPY',currency:'USD',bars:1300,last_day:'2026-11-13'},
 ...Array.from({length:24},(_,i)=>({symbol:'FR'+String(i).padStart(2,'0')+'.PA',
  currency:'EUR',bars:i<20?0:1300,last_day:i<20?null:'2026-11-13'}))
];
test('startup backfills incomplete 5-year histories but avoids recent complete symbols',()=>{
 const p=selectMarketBatches(rows,'BOOTSTRAP','2026-11-14');
 assert.equal(p.selected,20);
 assert.ok(p.groups.every(x=>x.mode==='history'&&x.symbols.length<=6));
 assert.equal(p.groups.flatMap(x=>x.symbols).length,20);
});
test('daily EU and USD jobs cover appropriate exchanges and use delta where possible',()=>{
 const eu=selectMarketBatches(rows,'EU_CLOSE','2026-11-16');
 assert.equal(eu.selected,25);
 assert.ok(!eu.groups.flatMap(x=>x.symbols).includes('SPY'));
 assert.ok(eu.groups.some(g=>g.mode==='delta'&&g.symbols.includes('EXSA.DE')));
 assert.ok(eu.groups.some(g=>g.mode==='history'&&g.symbols.includes('FR00.PA')));
 const us=selectMarketBatches(rows,'US_CLOSE','2026-11-16');
 assert.deepEqual(us.groups,[{mode:'delta',symbols:['SPY']}]);
});
test('low daily cap rotates through wide universes without losing benchmark',()=>{
 const a=selectMarketBatches(rows,'EU_CLOSE','2026-11-16',{maxSymbols:7});
 const b=selectMarketBatches(rows,'EU_CLOSE','2026-11-17',{maxSymbols:7});
 assert.equal(a.selected,7);
 assert.equal(a.remaining,18);
 assert.ok(a.groups.flatMap(g=>g.symbols).includes('EXSA.DE'));
 assert.notDeepEqual(a.groups,b.groups);
});
test('Paris clock accounts for CET/CEST around seasonal switches',()=>{
 const winter=parisClock(new Date('2026-11-16T19:45:00Z'));
 const summer=parisClock(new Date('2026-07-16T18:45:00Z'));
 assert.equal(winter.minute,20*60+45);
 assert.equal(summer.minute,20*60+45);
 assert.equal(winter.weekday,'Mon');
});
test('rejects unsupported and pathological collection plans',()=>{
 assert.throws(()=>selectMarketBatches(rows,'UNKNOWN','2026-11-16'),/Invalid/);
 assert.throws(()=>selectMarketBatches(rows,'EU_CLOSE','2026-11-16',{maxSymbols:1000}),/Invalid/);
});

test('outages exceeding 60 days force 5-year refill rather than short delta window',()=>{
 const old=[{symbol:'EXSA.DE',currency:'EUR',bars:1200,last_day:'2026-07-01'}];
 const p=selectMarketBatches(old,'BOOTSTRAP','2026-11-14');
 assert.deepEqual(p.groups,[{mode:'history',symbols:['EXSA.DE']}]);
 const future=selectMarketBatches([{...old[0],last_day:'2026-12-01'}],
  'BOOTSTRAP','2026-11-14');
 assert.deepEqual(future.groups,[{mode:'history',symbols:['EXSA.DE']}]);
});

test('large universes rotate by a full batch, not one ticker per day',()=>{
 const big=Array.from({length:1080},(_,i)=>({
  symbol:'X'+String(i).padStart(4,'0'),currency:'EUR',bars:1000,last_day:'2026-11-13'
 }));
 const observed=new Set();
 for(let day=16;day<=25;day++){
  const p=selectMarketBatches(big,'EU_CLOSE','2026-11-'+day,{maxSymbols:120});
  assert.equal(p.selected,120);
  for(const row of p.groups)for(const symbol of row.symbols)observed.add(symbol);
 }
 assert.equal(observed.size,1080);
});
test('bootstrap does not permanently starve a large set of failed histories',()=>{
 const big=Array.from({length:300},(_,i)=>({
  symbol:'B'+String(i).padStart(4,'0'),currency:'EUR',bars:0,last_day:null
 }));
 const observed=new Set();
 for(let day=16;day<=18;day++){
  const p=selectMarketBatches(big,'BOOTSTRAP','2026-11-'+day,{maxSymbols:120});
  for(const row of p.groups)for(const symbol of row.symbols)observed.add(symbol);
 }
 assert.equal(observed.size,300);
});

test('Non-EUR/USD equities are excluded from all collection jobs',()=>{
 const multi=[{symbol:'AZN.L',currency:'GBP',bars:1100,last_day:'2026-11-12'},
  {symbol:'NOVN.SW',currency:'CHF',bars:1100,last_day:'2026-11-12'},
  {symbol:'AAPL',currency:'USD',bars:1100,last_day:'2026-11-12'}];
 const europe=selectMarketBatches(multi,'EU_CLOSE','2026-11-13');
 const usa=selectMarketBatches(multi,'US_CLOSE','2026-11-13');
 assert.equal(europe.selected,0);
 const bootstrap=selectMarketBatches(multi,'BOOTSTRAP','2026-11-20');
 assert.deepEqual(bootstrap.groups.flatMap(x=>x.symbols),['AAPL']);
 assert.deepEqual(usa.groups.flatMap(x=>x.symbols),['AAPL']);
});
