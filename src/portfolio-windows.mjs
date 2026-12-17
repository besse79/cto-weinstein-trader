import {aggregateWeeks} from './weinstein.mjs';

const sum=items=>items.reduce((x,y)=>x+y,0);
const mean=items=>items.length?sum(items)/items.length:null;
const weekMs=7*86400000;

// Trailing returns of one continuous simulation. Entries and marks before
// each boundary are preserved. Missing calendar weeks never become flat returns.
export function portfolioWindows({equityCurve,orders,trades,benchmarkDaily}){
 const benchmark=new Map(aggregateWeeks(benchmarkDaily).map(x=>[x.week,x.close]));
 return [4,13,26,52,104].map(weeks=>{
  const series=equityCurve.slice(-weeks-1);
  const from=series[0]?.week,to=series.at(-1)?.week;
  if(series.length!==weeks+1||series.some((x,i)=>x.equity<=0||
    Date.parse(x.week)-Date.parse(from)!==i*weekMs))
   return {weeks,available:false,reason:'INCOMPLETE_WEEKLY_HISTORY'};
  const rows=series.slice(1);
  const returns=rows.map((x,i)=>x.equity/series[i].equity-1);
  const avg=mean(returns);
  const sigma=Math.sqrt(sum(returns.map(r=>(r-avg)**2))/(weeks-1));
  const downside=Math.sqrt(mean(returns.map(r=>Math.min(0,r)**2)));
  let peak=series[0].equity,drawdown=0;
  for(const row of rows){
   peak=Math.max(peak,row.equity);
   drawdown=Math.max(drawdown,1-row.equity/peak);
  }
  const fills=orders.filter(o=>o.week>from&&o.week<=to);
  const closed=trades.filter(t=>t.exitWeek>from&&t.exitWeek<=to);
  const gains=sum(closed.map(t=>Math.max(0,t.pnl)));
  const losses=sum(closed.map(t=>Math.max(0,-t.pnl)));
  const startEquity=series[0].equity;
  const ratio=series.at(-1).equity/startEquity;
  // Attribute costs of these exact executions, without re-sizing positions
  // or adding back any fees incurred before the window opened.
  const fees=sum(fills.map(o=>o.fee)),slippage=sum(fills.map(o=>o.slippage));
  const costDragPct=100*(fees+slippage)/startEquity;
  const grossReturnPct=100*(ratio-1)+costDragPct;
  return {weeks,available:true,from,to,warmupWeeks:rows.filter(x=>x.warmup).length,returnPct:100*(ratio-1),
   annualizedPct:weeks>=52?100*(ratio**(52/weeks)-1):null,
   benchmarkPct:series.every(x=>benchmark.has(x.week))?100*(benchmark.get(to)/benchmark.get(from)-1):null,
   maxDrawdownPct:100*drawdown,sharpe:sigma?Math.sqrt(52)*avg/sigma:null,
   sortino:downside?Math.sqrt(52)*avg/downside:null,
   profitFactor:losses?gains/losses:null,executions:fills.length,closed:closed.length,
   winRatePct:closed.length?100*closed.filter(t=>t.pnl>0).length/closed.length:null,
   exposurePct:100*mean(rows.map(x=>1-x.cash/x.equity)),
   averageHoldingWeeks:mean(closed.map(t=>t.holdingWeeks)),
   turnoverPct:100*sum(fills.map(o=>o.notional))/mean(rows.map(x=>x.equity)),
   fees,slippage,costDragPct,grossReturnPct};
 });
}
