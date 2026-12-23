import {aggregateWeeks} from './weinstein.mjs';

// Retrospective arithmetic in EUR on the same trailing window. Lagged
// holdings are the exposure proxy. The residual includes intra-week timing.
export function attributePortfolio({equityCurve,orders,benchmarkDaily},weeks){
 if(!Number.isInteger(weeks)||weeks<1)throw Error('INVALID_HORIZON');
 const points=equityCurve.slice(-weeks-1);
 const first=points[0],last=points.at(-1);
 if(points.length!==weeks+1||points.some((p,i)=>
  !Number.isFinite(p.equity)||p.equity<=0||!Number.isFinite(p.cash)||
  p.cash<0||p.cash>p.equity||Date.parse(p.week)-Date.parse(first.week)!==i*604800000))
  throw Error('INVALID_CURVE');
 const prices=new Map(aggregateWeeks(benchmarkDaily).map(x=>[x.week,x.close]));
 if(points.some(p=>!Number.isFinite(prices.get(p.week))||prices.get(p.week)<=0))
  throw Error('INCOMPLETE_BENCHMARK');
 let fees=0,slippage=0;
 for(const o of orders){
  if(!Number.isFinite(Date.parse(o.week)))throw Error('INVALID_FILL_WEEK');
  if(o.week<=first.week||o.week>last.week)continue;
  if(!points.some(p=>p.week===o.week)||![o.fee,o.slippage].every(x=>Number.isFinite(x)&&x>=0))
   throw Error('INVALID_FILL_COST');
  fees+=o.fee;slippage+=o.slippage;
 }
 let cashEffect=0,warmupCashEffect=0,capitalEffect=0,investedReference=0;
 for(let i=1;i<points.length;i++){
  const prev=points[i-1],p=points[i];
  const r=prices.get(p.week)/prices.get(prev.week)-1;
  const passiveStart=first.equity*prices.get(prev.week)/prices.get(first.week);
  investedReference+=(prev.equity-prev.cash)*r;
  cashEffect-=prev.cash*r;
  if(p.warmup)warmupCashEffect-=prev.cash*r;
  capitalEffect+=(prev.equity-passiveStart)*r;
 }
 const net=last.equity-first.equity;
 const benchmark=first.equity*(prices.get(last.week)/prices.get(first.week)-1);
 const selectionAndTiming=net+fees+slippage-investedReference;
 const gap=net-benchmark;
 if(!Number.isFinite(gap)||Math.abs(selectionAndTiming+cashEffect+capitalEffect-fees-slippage-gap)>1e-7)
  throw Error('ATTRIBUTION_MISMATCH');
 return {weeks,from:first.week,to:last.week,initial:first.equity,net,benchmark,gap,
  cashEffect,warmupCashEffect,capitalEffect,fees,slippage,selectionAndTiming,
  researchOnly:true,executionAuthorized:false};
}
