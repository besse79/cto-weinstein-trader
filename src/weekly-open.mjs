// The strategy requires a completed Friday and the first subsequent MIC session.
export function weeklyOpen(sessions,day){
 const at=Date.parse(day+'T12:00:00Z'),weekday=new Date(at).getUTCDay();
 if(!(weekday>=1&&weekday<=5))return null;
 const friday=new Date(at-(weekday+2)*86400000).toISOString().slice(0,10);
 const i=sessions.findIndex(row=>row.date===friday);
 const next=sessions[i+1];
 if(i<0||!next||next.date<=friday||next.date>day||!next.opensAt?.startsWith(next.date+'T'))return null;
 return {signalDay:friday,day:next.date,openAt:next.opensAt};
}
