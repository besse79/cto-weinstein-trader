const equalAmount=(left,right)=>Number.isFinite(left)&&Number.isFinite(right)&&
 Math.abs(left-right)<=0.0000011;

/** Never substitute an unrelated local closing price for an MKD valuation.
 * The cycle stores values rounded to six decimals, separately from prices.
 */
export function reconcilePaperDisplay({positions,cash,cycle}){
 const unavailable=reason=>({
  cash,equity:null,valuationStatus:reason,
  positions:positions.map(p=>({...p,last:null,quoteDate:null,alert:'MARK_UNAVAILABLE'}))
 });
 if(!positions.length&&cycle?.status!=='SUCCESS')return {
  cash,equity:cash,positions:[],valuationStatus:'CASH_ONLY'
 };
 if(cycle?.status!=='SUCCESS'||!Array.isArray(cycle.marks))return unavailable('NO_CURRENT_VALUATION');
 if(!equalAmount(cash,cycle.cash_eur)||cycle.marks.length!==positions.length)
  return unavailable('VALUATION_MISMATCH');
 let value=0;
 const marked=[];
 for(const p of positions){
  const m=cycle.marks.find(mark=>mark.symbol===p.symbol&&mark.instrument_id===p.id);
  if(!m||m.quantity!==p.qty||!Number.isFinite(m.close)||m.close<=0||
     !m.provider||!Number.isInteger(m.revision)||m.revision<1||
     !m.session_day||m.session_day>cycle.business_day||
     !Number.isFinite(m.market_value_eur)||m.market_value_eur<0||
     (m.source_close!=null
       ?m.close_precision!=='SOURCE_DECIMAL'||m.product_verified!==true||Number(m.source_close)!==m.close
       :m.close_precision==='SOURCE_DECIMAL'||Math.abs(m.close*m.quantity-m.market_value_eur)>(m.quantity+1)*0.00000051))
   return unavailable('POSITION_MARK_MISMATCH');
  value+=m.market_value_eur;
  marked.push({...p,last:m.close,quoteDate:m.session_day,marketValue:m.market_value_eur,
   closePrecision:m.close_precision??'LEGACY_6DP',sourceClose:m.source_close??null,
   alert:!p.stop?'STOP_MISSING':m.close<=p.stop?'SELL_REVIEW':'HOLD'});
 }
 if(!equalAmount(value,cycle.market_value_eur)||!equalAmount(cycle.cash_eur+value,cycle.equity_eur))
  return unavailable('VALUATION_MISMATCH');
 return {positions:marked,cash:cycle.cash_eur,equity:cycle.equity_eur,valuationStatus:'MKD_RECONCILED'};
}
