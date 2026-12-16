import {sizePaperPosition} from './paper-risk.mjs';
import {PAPER_EXIT_SLIPPAGE} from './paper-execution.mjs';

export const PAPER_ENTRY_SLIPPAGE = 0.001;
const six=x=>Math.round((x+Number.EPSILON)*1e6)/1e6;

// Prices and ledger quantities settle at six decimals. Size against the
// actual rounded stop exit, never against the unadjusted quote.
export function sizeOpening({cash,reference,stop,fee,fractional}){
 const price=six(reference*(1+PAPER_ENTRY_SLIPPAGE));
 const initialStop=six(stop);
 const stopFill=six(initialStop*(1-PAPER_EXIT_SLIPPAGE));
 if(!Number.isFinite(reference)||!Number.isFinite(stop)||reference<=initialStop||
    initialStop<=0||price<=initialStop||stopFill<=0)
  return {eligible:false,reason:'INVALID_PRICE_OR_STOP'};
 const size=sizePaperPosition({cash,entry:price,stop:stopFill,fee,fractional});
 if(!size.eligible)return size;
 const maxPlannedLoss=size.quantity*(price-stopFill)+2*fee;
 if(maxPlannedLoss>size.riskBudget||maxPlannedLoss>5)
  return {eligible:false,reason:'RISK_LIMIT'};
 return {...size,maxPlannedLoss,price,initialStop,stopFill};
}

export const publicationDay=day=>new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);

// A daily OPEN is a delayed simulation reference, never a quote observed
// at the opening auction. Only a previously committed instruction may settle.
export function checkCommitment({intent,session,bar,row,signalDay,stop,committedAt,asOf,businessDay}){
 if(!intent)return 'MISSED_FIRST_POST_SIGNAL_SESSION_NO_BACKFILL';
 if(!session||session.signalDay!==signalDay||intent.signalDay!==signalDay||
    intent.iid!==row.instrumentId||intent.mic!==row.mic||intent.symbol!==row.symbol||
    intent.openAt!==session.openAt||intent.session!==session.day||intent.stop!==stop)
  return 'PENDING_IDENTITY_OR_SIGNAL_CHANGED';
 if(!bar||bar.day!==intent.session||bar.day!==row.expectedLatestSession||
    businessDay!==publicationDay(intent.session))return 'PENDING_EXPIRED';
 const times=[intent.asOf,committedAt,session.openAt,bar.publishedAt,bar.firstAvailableAt,bar.observedAt,asOf]
  .map(x=>x instanceof Date?x.getTime():typeof x==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN);
 if(!times.every(Number.isFinite)||times.some((x,i)=>i>0&&x<times[i-1])||
    times[1]>=times[2]||intent.asOf.slice(0,10)!==session.day||
    session.openAt.slice(0,10)!==session.day||asOf.slice(0,10)!==businessDay)
  return 'PENDING_TIMELINE_INVALID';
 return null;
}

export function intentHistory({previous,pending,buys,noFillReasons,candidates}){
 const history=pending.map(x=>({...x,status:'PENDING'}));
 for(const intent of previous.values()){
  const buy=buys.find(b=>b.symbol===intent.symbol);
  const reason=noFillReasons.find(n=>n.symbol===intent.symbol)?.reason??
   candidates.find(c=>c.symbol===intent.symbol)?.reasons?.join(',')??'CANDIDATE_UNAVAILABLE';
  const status=buy?'EXECUTED':reason==='PENDING_EXPIRED'||reason==='FIRST_POST_SIGNAL_SESSION_NOT_AVAILABLE'
   ?'EXPIRED':reason==='PENDING_SIZE_CHANGED'?'CANCELLED':'INVALIDATED';
  history.push({...intent,status,reason:buy?null:reason,orderId:buy?.orderId??null});
 }
 return history;
}

// Freeze the maximum slipped fill BEFORE the opening. No observation from
// the target session participates in the cap or quantity calculation.
export const OPENING_POLICY='PRECOMMITTED_LIMIT_V1';
export function openingTerms({cash,reference,stop,fee,fractional}){
 const size=sizeOpening({cash,reference,stop,fee,fractional});
 if(!size.eligible)return null;
 const max=Math.min(size.stopFill+(size.riskBudget-2*fee)/size.quantity,
  (cash*0.25-fee)/size.quantity);
 const priceLimit=Math.floor(max*1e6)/1e6;
 if(!Number.isFinite(priceLimit)||priceLimit<size.price)return null;
 return {policy:OPENING_POLICY,cash,reference,stop,fee,fractional,quantity:size.quantity,priceLimit,
  entrySlippage:PAPER_ENTRY_SLIPPAGE,exitSlippage:PAPER_EXIT_SLIPPAGE};
}

export function acceptsOpening(intent,price,fee,fractional){
 const terms=intent?.terms;
 if(!terms||terms.policy!==OPENING_POLICY||terms.fee!==fee||terms.fractional!==fractional||
    terms.quantity!==intent.quantity||terms.stop!==intent.stop||terms.reference!==intent.reference)return false;
 const expected=openingTerms(terms);
 return !!expected&&Object.entries(expected).every(([key,value])=>terms[key]===value)&&
  Number.isFinite(price)&&price<=terms.priceLimit&&price>terms.stop;
}
