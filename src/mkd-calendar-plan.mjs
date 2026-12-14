import {weeklyOpen} from './weekly-open.mjs';
import {micCandidates} from './mkd-universe.mjs';
import {fetchMkdCalendarSessions} from './mkd-readonly.mjs';

const offsetDay=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);

// Read one validated session list per exchange before the large scanner request.
// Only transport failures can be retried. Never retry failed identity/version gates.
export async function paperCalendarPlan({day,instruments,baseUrl,
 load=fetchMkdCalendarSessions,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 if(!Array.isArray(instruments)||!instruments.length)throw Error('MKD_PAPER_UNIVERSE_EMPTY');
 const mics=[...new Set(['XETR','ARCX',...instruments.flatMap(x=>micCandidates(x.symbol,x.currency))])].sort();
 const short={},expectedSessionsByMic={},firstOpenByMic={};
 const start=offsetDay(day,-600),endExclusive=offsetDay(day,1);
 for(const mic of mics){
  let cal;
  for(let attempt=1; ;attempt++){
   try{
    cal=await load({baseUrl,mic,start,endExclusive});
    break;
   }catch(error){
    if(attempt>=3||!error?.message?.startsWith('MKD_NETWORK_UNAVAILABLE'))throw error;
    await pause(1200*attempt);
   }
  }
  firstOpenByMic[mic]=weeklyOpen(cal.sessions,day);
  expectedSessionsByMic[mic]=cal.days.filter(d=>d<day);
  short[mic]=expectedSessionsByMic[mic].filter(d=>d>=offsetDay(day,-14));
 }
 return {short,instruments,expectedSessionsByMic,firstOpenByMic,start};
}
