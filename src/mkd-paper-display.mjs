const enabled=values=>values.enabled===true&&values.paperOnly===true&&
 values.brokerEnabled!==true&&values.liveExecutionAuthorized!==true;

/** Convert the latest persisted MKD PAPER cycle into a read-only UI report. */
export function buildMkdPaperDisplay(run,flags={}){
 const paperEnabled=enabled(flags);
 const details=run?.details&&typeof run.details==='object'?run.details:{};
 const hasCandidates=Array.isArray(details.paperCandidates);
 const reportComplete=hasCandidates||run?.status==='BLOCKED';
 return {
  source:'MKD_PAPER',mode:'PAPER_AUTOMATIC',automatic:true,
  businessDay:run?.business_day??null,status:run?.status??'NOT_RUN',
  dataMode:details.dataMode??null,certified:details.certified===true,
  warning:details.warning??null,paperEnabled,executionAuthorized:false,brokerCalls:0,
  initialCash:500,cash:run?.cash_eur??details.cash??500,
  equity:run?.equity_eur??details.equity??500,
  positionsOpen:Number(details.positionsOpen??0),
  benchmarkDay:details.benchmarkDay??null,benchmarkFresh:details.benchmarkFresh===true,
  signalWeekExpected:details.signalWeekExpected??null,
  screened:Number(details.screened??0),eligibleCount:Number(details.eligible??0),
  orderCount:Number(run?.order_count??0),orderWindowOpen:details.orderWindowOpen===true,
  weekendResearchOnly:details.weekendResearchOnly===true,
  reportComplete,
  reportBlockReason:reportComplete?null:'PAPER_CANDIDATE_DETAILS_NOT_RECORDED_FOR_CYCLE',
  blockReasons:Array.isArray(details.reasons)?details.reasons:[],
  candidates:hasCandidates?details.paperCandidates:[],
  noFillReasons:Array.isArray(details.noFillReasons)?details.noFillReasons:[],
  limitations:[
   'Lecture seule: les ordres PAPER sont créés uniquement par le cycle automatique.',
   'Les données staged_unverified restent non certifiées et ne peuvent pas autoriser une exécution réelle.'
  ]
 };
}
