/** Present local PostgreSQL import history without treating a DB status as process liveness. */
/** @param {{coverage:{recent?:number|string|null,latest_day?:string|null},jobs:Array<{status?:string,[key:string]:unknown}>,schedulerActive?:boolean}} input */
export function presentLocalCollectionStatus({coverage,jobs,schedulerActive=false}={}){
 if(!coverage||!Array.isArray(jobs)||typeof schedulerActive!=='boolean')
  throw new Error('Invalid local collection status');
 const running=jobs.filter(job=>String(job?.status??'').toUpperCase()==='RUNNING');
 const hasRecentData=Number(coverage.recent)>0;
 return {
  source:'W_LOCAL_POSTGRESQL_HISTORY',
  dataState:hasRecentData?'RECENT_BY_EXISTING_4_DAY_RULE':'STALE_OR_NO_RECENT_DATA',
  latestDay:coverage.latest_day??null,
  scheduler:{active:schedulerActive,state:schedulerActive?'ACTIVE':'ABSENT'},
  schedulerMessage:schedulerActive
   ?'Le scheduler local est déclaré actif par cette release.'
   :'Scheduler local absent; les statuts de traitement en base sont historiques, pas un heartbeat.',
  activeJobCount:schedulerActive?running.length:0,
  staleRunningRecordCount:schedulerActive?0:running.length,
  jobs:jobs.map(job=>({...job,
   presentedStatus:!schedulerActive&&String(job?.status??'').toUpperCase()==='RUNNING'
    ?'STALE_RECORD_NO_SCHEDULER':job.status}))
 };
}
