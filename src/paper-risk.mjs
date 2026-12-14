/** Deterministic, paper-only risk and sizing calculations. No broker integration. */
const finitePositive=(x)=>Number.isFinite(x)&&x>0;
export const fractionsEnabled=()=>typeof process!=='undefined' && process.env.TF_PAPER_FRACTIONS==='1';
export function sizePaperPosition({cash,entry,stop,riskFraction=0.01,maxAllocationFraction=0.25,fee=0,fractional=false,exitSlippage=0}){
 if(![cash,entry,stop,riskFraction,maxAllocationFraction,fee,exitSlippage].every(Number.isFinite))
  return {eligible:false,reason:'NON_FINITE_INPUT'};
 if(!finitePositive(cash)||!finitePositive(entry)||!finitePositive(stop)||stop>=entry)
  return {eligible:false,reason:'INVALID_PRICE_OR_STOP'};
 if(riskFraction<=0||riskFraction>0.05||maxAllocationFraction<=0||maxAllocationFraction>1||fee<0||exitSlippage<0||exitSlippage>=1)
  return {eligible:false,reason:'INVALID_RISK_LIMIT'};
 // Plan against the simulated stop fill. An opening gap can still exceed this estimate.
 const perShareRisk=entry-stop*(1-exitSlippage);
 const riskBudget=Math.min(5,cash*riskFraction);
 const scale=fractional?1e6:1;
 const bound=Math.min(Math.max(0,riskBudget-2*fee)/perShareRisk,
  (cash*maxAllocationFraction-fee)/entry,(cash-fee)/entry);
 let units=Math.max(0,Math.floor(bound*scale));
 if(!Number.isSafeInteger(units))return {eligible:false,reason:'UNSAFE_QUANTITY'};
 let quantity=units/scale;
 if(quantity*perShareRisk+2*fee>riskBudget||quantity*entry+fee>Math.min(cash,cash*maxAllocationFraction))
  quantity=(--units)/scale;
 if(quantity<=0||quantity*entry<0.000001)return {eligible:false,reason:'INSUFFICIENT_CAPITAL_OR_RISK',riskBudget};
 return {eligible:true,quantity,notional:quantity*entry,initialStop:stop,
  maxPlannedLoss:quantity*perShareRisk+2*fee,riskBudget,
  cashRemaining:cash-quantity*entry-fee};
}
/** Stops are simulated on completed daily OHLC candles; adverse opening gaps fill at open. */
export function simulateLongStop({stop,open,low,high}){
 if(![stop,open,low,high].every(finitePositive)||low>high||open<low||open>high)
  return {triggered:false,reason:'INVALID_CANDLE'};
 if(open<=stop)return {triggered:true,fill:open,reason:'OPEN_GAP'};
 if(low<=stop)return {triggered:true,fill:stop,reason:'STOP_TOUCHED'};
 return {triggered:false,reason:'NOT_TOUCHED'};
}
