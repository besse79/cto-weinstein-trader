import {fetchMkdCalendarSessions,fetchMkdObservations} from './mkd-readonly.mjs';
import {micCandidates} from './mkd-universe.mjs';
import {stagedPaperProvenanceValid} from './mkd-paper-cycle.mjs';

// Daily lows on the entry day may precede the fill. Flag for review only.
export async function watch(account,baseUrl,{
 calendar=fetchMkdCalendarSessions,history=fetchMkdObservations,asOf=new Date().toISOString()
}={}){
 const positions=[];
 const today=asOf.slice(0,10);
 for(const position of account.positions){
  const {symbol,qty,stop,quoteDate}=position;
  const item={symbol,ledgerDay:quoteDate,freshness:'UNKNOWN',risk:'UNKNOWN'};
  positions.push(item);
  try{
   const trades=account.trades.filter(t=>t.symbol===symbol);
   const trade=trades[0];
   const venues=micCandidates(symbol,'EUR');
   if(venues.length!==1||trades.length!==1||trade.side!=='BUY'||trade.mode!=='PAPER'||
      Number(trade.qty)!==qty||!(qty>0&&stop>0)||!(Date.parse(trade.created_at)<=Date.parse(asOf)))
    throw Error('POSITION_REVIEW_REQUIRED');
   const start=new Date(trade.created_at).toISOString().slice(0,10);
   const mic=venues[0];
   const {days}=await calendar({baseUrl,mic,start,endExclusive:today});
   const end=days.at(-1);
   if(!end)throw Error('NO_PRIOR_SESSION');
   const {bars,instrumentIdentity,currency,instrumentId}=await history({baseUrl,symbol,mic,start,end,asOf});
   if(currency!=='EUR'||!(Date.parse(instrumentIdentity?.valid_from)<=Date.parse(trade.created_at))||
      !bars.length||new Set(bars.map(b=>b.day)).size!==bars.length||
      bars.some(b=>!days.includes(b.day)||!stagedPaperProvenanceValid(b)||
                    Date.parse(b.observedAt)>Date.parse(asOf)))throw Error('UNVERIFIED_HISTORY');
   const gaps=days.filter(d=>!bars.some(b=>b.day===d));
   const last=bars.at(-1);
   const alerts=bars.filter(b=>b.low<=stop).map(b=>b.day);
   Object.assign(item,{mic,instrumentId,expected:end,day:last.day,close:last.close,
    provider:last.provider,source:last.source,quality:last.qualityStatus,revision:last.revision,
    received:last.firstAvailableAt,gaps,stop,alerts,value:qty*last.close,
    freshness:last.day===end?'CURRENT_EOD':'STALE',
    risk:alerts.length?'REVIEW':gaps.length?'UNKNOWN':'NO_DAILY_BREACH'});
  }catch(error){item.error=error.message;}
 }
 const complete=positions.every(p=>p.freshness==='CURRENT_EOD');
 return {asOf,positions,ledgerEquity:account.equity,certified:false,executionAuthorized:false,
  indicativeEUR:complete?positions.reduce((n,p)=>n+p.value,account.cash):null};
}
