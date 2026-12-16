import {screenPaperCandidates,PAPER_FEE} from './paper-candidates.mjs';
import {fractionsEnabled} from './paper-risk.mjs';
import {evaluatePaperBar,PAPER_EXIT_SLIPPAGE} from './paper-execution.mjs';
import {openingTerms,acceptsOpening,checkCommitment,intentHistory,sizeOpening,publicationDay,PAPER_ENTRY_SLIPPAGE} from './paper-opening.mjs';
import {parisClock} from './market-collection-plan.mjs';

const DAY=/^\d{4}-\d{2}-\d{2}$/;
const round=x=>Math.round((x+Number.EPSILON)*1e6)/1e6;
const validTimestamp=x=>typeof x==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(x)&&Number.isFinite(Date.parse(x));
const validDay=x=>typeof x==='string'&&DAY.test(x)&&
 Number.isFinite(Date.parse(x+'T12:00:00Z'))&&new Date(x+'T12:00:00Z').toISOString().slice(0,10)===x;
const provenanceOk=bar=>bar?.source==='MKD'&&bar.qualityStatus==='valid'&&
 typeof bar.provider==='string'&&bar.provider.length>0&&Number.isInteger(bar.revision)&&bar.revision>0&&
 validTimestamp(bar.publishedAt)&&validTimestamp(bar.firstAvailableAt)&&validTimestamp(bar.observedAt);
export const stagedPaperProvenanceValid=bar=>bar?.source==='MKD'&&bar.qualityStatus==='staged_unverified'&&
 typeof bar.provider==='string'&&bar.provider.length>0&&Number.isInteger(bar.revision)&&bar.revision>0&&
 validTimestamp(bar.publishedAt)&&validTimestamp(bar.firstAvailableAt)&&
 validTimestamp(bar.observedAt)&&Date.parse(bar.publishedAt)<=Date.parse(bar.firstAvailableAt)&&
 Date.parse(bar.firstAvailableAt)<=Date.parse(bar.observedAt)&&
 validDay(bar.day)&&bar.day<new Date(bar.observedAt).toISOString().slice(0,10)&&
 bar.paperEligible===false;
const stagedTraceOk=stagedPaperProvenanceValid;
export function explainMkdPaperRowDataGate(row,mode,cutoff){
 const reasons=[];
 if(!row)return ['MKD_PAPER_ROW_MISSING'];
 if(row.currency!=='EUR')reasons.push('CURRENCY_NOT_EUR');
 if(row.source!=='MKD')reasons.push('SOURCE_NOT_MKD');
 if(!Array.isArray(row.bars)||!row.bars.length)reasons.push('MKD_BARS_MISSING');
 if(row.sessionCoverageComplete!==true)reasons.push('SESSION_COVERAGE_INCOMPLETE');
 if(row.dataFresh!==true)reasons.push('DATA_NOT_FRESH');
 if(row.identityValid!==true)reasons.push('MKD_IDENTITY_NOT_VALID');
 if(row.paperDataTraceable!==true)reasons.push('PAPER_PROVENANCE_INCOMPLETE');
 if(mode==='MKD_STAGED_PAPER'&&(!Number.isInteger(row.weeks)||row.weeks<52))
  reasons.push('PAPER_HISTORY_BELOW_52_WEEKS');
 const cut=Date.parse(cutoff);
 if(!Number.isFinite(cut)||!validDay(String(cutoff).slice(0,10)))return [...new Set([...reasons,'INVALID_PAPER_CUTOFF'])];
 const identity=row.instrumentIdentity;
 const validFrom=typeof identity?.valid_from==='string'&&validTimestamp(identity.valid_from)
  ?Date.parse(identity.valid_from):NaN;
 const validTo=identity?.valid_to===null?null:
  typeof identity?.valid_to==='string'&&validTimestamp(identity.valid_to)
   ?Date.parse(identity.valid_to):NaN;
 if(!identity)reasons.push('MKD_INSTRUMENT_IDENTITY_MISSING');
 else {
  if(identity.instrument_id!==row.instrumentId)reasons.push('MKD_INSTRUMENT_ID_MISMATCH');
  if(identity.symbol!==row.symbol)reasons.push('MKD_SYMBOL_MISMATCH');
  if(identity.mic!==row.mic)reasons.push('MKD_MIC_MISMATCH');
  if(identity.currency!=='EUR')reasons.push('MKD_IDENTITY_CURRENCY_MISMATCH');
  if(typeof identity.provider!=='string'||!identity.provider)reasons.push('MKD_IDENTITY_PROVIDER_MISSING');
  if(!Number.isFinite(validFrom))reasons.push('MKD_IDENTITY_VALID_FROM_INVALID');
  else if(validFrom>cut)reasons.push('MKD_IDENTITY_NOT_YET_VALID');
  if(identity.valid_to!==null){
   if(!Number.isFinite(validTo))reasons.push('MKD_IDENTITY_VALID_TO_INVALID');
   else if(validTo<=cut)reasons.push('MKD_IDENTITY_EXPIRED');
  }
 }
 if(!Array.isArray(row.bars)||!row.bars.length)return [...new Set(reasons)];
 const dates=new Set();let previous=null;
 for(const bar of row.bars){
  if(!validDay(bar.day)){reasons.push('BAR_SESSION_DAY_INVALID');continue;}
  if(bar.day>=String(cutoff).slice(0,10))reasons.push('BAR_AFTER_PAPER_CUTOFF');
  if(dates.has(bar.day))reasons.push('DUPLICATE_BAR_SESSION_DAY');
  if(previous!==null&&bar.day<=previous)reasons.push('BAR_SESSIONS_NOT_CHRONOLOGICAL');
  dates.add(bar.day);previous=bar.day;
  const times=[bar.observedAt,bar.publishedAt,bar.firstAvailableAt].filter(x=>x!=null).map(Date.parse);
  if(times.some(x=>!Number.isFinite(x)))reasons.push('BAR_TIMESTAMP_INVALID');
  if(times.some(x=>Number.isFinite(x)&&x>cut))reasons.push('BAR_TIMESTAMP_AFTER_PAPER_CUTOFF');
 }
 if(mode==='MKD_CERTIFIED'){
  if(row.qualityStatus!=='valid')reasons.push('ROW_QUALITY_NOT_VALID');
  row.bars.forEach((bar,index)=>{
   if(bar.qualityStatus!=='valid')reasons.push(`BAR_${index}_QUALITY_NOT_VALID`);
   if(!provenanceOk(bar))reasons.push(`BAR_${index}_CERTIFIED_PROVENANCE_INCOMPLETE`);
  });
 }else if(mode==='MKD_STAGED_PAPER'){
  if(row.qualityStatus!=='staged_unverified')reasons.push('ROW_QUALITY_NOT_STAGED_UNVERIFIED');
  row.bars.forEach((bar,index)=>{
   if(!stagedTraceOk(bar)){
    if(bar?.source!=='MKD')reasons.push(`BAR_${index}_SOURCE_NOT_MKD`);
    if(bar?.qualityStatus!=='staged_unverified')reasons.push(`BAR_${index}_QUALITY_NOT_STAGED_UNVERIFIED`);
    if(typeof bar?.provider!=='string'||!bar.provider)reasons.push(`BAR_${index}_PROVIDER_MISSING`);
    if(!Number.isInteger(bar?.revision)||bar.revision<1)reasons.push(`BAR_${index}_REVISION_INVALID`);
    if(!validTimestamp(bar?.publishedAt))reasons.push(`BAR_${index}_PUBLISHED_AT_INVALID`);
    if(!validTimestamp(bar?.firstAvailableAt))reasons.push(`BAR_${index}_FIRST_AVAILABLE_AT_INVALID`);
    if(!validTimestamp(bar?.observedAt))reasons.push(`BAR_${index}_OBSERVED_AT_INVALID`);
    if(validTimestamp(bar?.publishedAt)&&validTimestamp(bar?.firstAvailableAt)&&
       Date.parse(bar.publishedAt)>Date.parse(bar.firstAvailableAt)||
       validTimestamp(bar?.firstAvailableAt)&&validTimestamp(bar?.observedAt)&&
       Date.parse(bar.firstAvailableAt)>Date.parse(bar.observedAt)||
       validDay(bar?.day)&&validTimestamp(bar?.observedAt)&&
       bar.day>=new Date(bar.observedAt).toISOString().slice(0,10))
     reasons.push(`BAR_${index}_STAGED_TIMESTAMP_ORDER_INVALID`);
    if(bar?.paperEligible!==false)reasons.push(`BAR_${index}_PAPER_FLAG_INVALID`);
   }
  });
 }else reasons.push('PAPER_DATA_MODE_UNSUPPORTED');
 return [...new Set(reasons)];
}
const rowDataReady=(row,mode,cutoff)=>explainMkdPaperRowDataGate(row,mode,cutoff).length===0;
function computeLedger(rows,initial){
 let cash=initial;const positions=new Map();
 for(const o of rows){
  const q=Number(o.qty),p=Number(o.price),fee=Number(o.fee);
  if(!Number.isFinite(q)||q<=0||!Number.isFinite(p)||p<=0||!Number.isFinite(fee)||fee<0||o.currency!=='EUR')
   throw Error('PAPER_LEDGER_INVALID_ORDER');
  const old=positions.get(o.symbol)??0;
  positions.set(o.symbol,round(old+(o.side==='BUY'?q:-q)));
  cash+=o.side==='BUY'?-(q*p+fee):q*p-fee;
 }
 for(const [symbol,q] of positions){
  if(q< -1e-8)throw Error('PAPER_LEDGER_SHORT_POSITION');
  if(q<=1e-8)positions.delete(symbol);
 }
 if(cash< -1e-7)throw Error('PAPER_LEDGER_NEGATIVE_CASH');
 return {cash:round(Math.max(0,cash)),positions};
}
async function writeTradeEvent(db,{orderId,instrumentId,row,side,signalDay,fillDay,scan}){
 const bar=row.bars.find(x=>x.day===fillDay);
 const valid=scan.dataMode==='MKD_CERTIFIED'?provenanceOk(bar):stagedTraceOk(bar);
 if(!valid||typeof row.instrumentId!=='string'||!row.instrumentId||
  typeof row.mic!=='string'||!/^[A-Z0-9]{4}$/.test(row.mic))
  throw Error('PAPER_TRADE_PROVENANCE_INCOMPLETE:'+row.symbol);
 await db.query(`INSERT INTO mkd_paper_trade_events(order_id,instrument_id,side,signal_day,fill_day,
  mkd_instrument_id,mic,source,quality_status,data_mode,certified,provider,revision,published_at,
  first_available_at,observed_at,warning)
  VALUES($1,$2,$3,$4,$5,$6,$7,'MKD',$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
  [orderId,instrumentId,side,signalDay??null,fillDay,row.instrumentId,row.mic,row.qualityStatus,
   scan.dataMode,scan.certified===true,bar.provider,bar.revision,bar.publishedAt,
   bar.firstAvailableAt,bar.observedAt,row.paperWarning??scan.paperWarning??null]);
}

/**
 * One isolated daily PAPER cycle. No broker code is reachable from this module.
 * Staged observations are accepted only in the explicitly enabled local PAPER
 * path, with exact source timestamps and complete benchmark-session coverage.
 */
export async function executeMkdPaperCycle(client,{businessDay,scan,enabled=false,paperOnly=false,
 brokerEnabled=false,expectedCount=null,fee=PAPER_FEE,firstOpenByMic=null}={}){
 if(!validDay(businessDay)||fee!==PAPER_FEE||enabled!==true||paperOnly!==true||brokerEnabled===true)
  throw Error('MKD_PAPER_CYCLE_DISABLED_OR_INVALID');
 if(!scan||scan.source!=='MKD_VERSIONED_READ_ONLY'||scan.mode!=='PAPER_CANDIDATES'||
  scan.executionAuthorized!==false||typeof scan.paperEligible!=='boolean'||!Array.isArray(scan.results)||
  !['MKD_CERTIFIED','MKD_STAGED_PAPER'].includes(scan.dataMode))
  throw Error('MKD_PAPER_SCAN_NOT_AUTHORIZED');
 if(!validTimestamp(scan.asOf)||
  Date.parse(scan.asOf)>Date.now()||parisClock(new Date(Date.now())).day!==businessDay||scan.asOf.slice(0,10)!==businessDay)throw Error('MKD_PAPER_CUTOFF_INVALID');
 if(expectedCount!==null&&scan.counts?.total!==expectedCount)
  throw Error('MKD_PAPER_SCAN_COUNT_MISMATCH');
 const rowsBySymbol=new Map();
 for(const row of scan.results){
  if(!row||typeof row.symbol!=='string'||rowsBySymbol.has(row.symbol))throw Error('MKD_PAPER_SCAN_IDENTITY_INVALID');
  rowsBySymbol.set(row.symbol,row);
 }
 const benchmark=scan.benchmarks?.EUR;
 if(!benchmark?.latest||!validDay(benchmark.latest)||!['valid','staged_unverified'].includes(benchmark.qualityStatus))
  throw Error('MKD_PAPER_BENCHMARK_UNAVAILABLE');
 if(scan.paperEligible===true&&(!benchmark.identityValid||!benchmark.sessionCoverageComplete||!benchmark.dataFresh||
  benchmark.expectedLatestSession!==benchmark.latest||
  !benchmark.provenanceComplete||scan.dataMode==='MKD_CERTIFIED'&&benchmark.qualityStatus!=='valid'))
  throw Error('MKD_PAPER_BENCHMARK_NOT_QUALIFIED');
 const db=client;
 await db.query('BEGIN');
 try{
  const lock=await db.query('SELECT pg_try_advisory_xact_lock($1) AS ok',[147015]);
  if(lock.rows[0]?.ok!==true){await db.query('ROLLBACK');return {status:'SKIPPED_LOCKED'};}
  const prior=await db.query('SELECT status FROM mkd_paper_cycle_runs WHERE business_day=$1 FOR UPDATE',[businessDay]);
  if(prior.rows[0]){
   await db.query('ROLLBACK');return {status:'SKIPPED_ALREADY_COMPLETE'};
  }
  await db.query(`INSERT INTO mkd_paper_cycle_runs(business_day,status,order_count,details)
   VALUES($1,'RUNNING',0,'{}'::jsonb)`,[businessDay]);
  const recorded=(await db.query(`
    SELECT details->'pending' AS pending,finished_at FROM mkd_paper_cycle_runs
    WHERE business_day<$1 ORDER BY business_day DESC LIMIT 1`,[businessDay])).rows[0];
  const previous=new Map((recorded?.pending??[]).map(p=>[p.symbol,p]));
  if(previous.size!==(recorded?.pending??[]).length)throw Error('DUPLICATE_INTENT');
  if(scan.paperEligible!==true){
   const details={dataMode:scan.dataMode,certified:scan.certified===true,
    warning:scan.paperWarning??null,blocked:true,
    intents:[...previous.values()].map(x=>({...x,status:'INVALIDATED',reason:'SCAN_BLOCKED'})),
    reasons:scan.paperBlockReasons??['MKD_PAPER_DATA_NOT_ELIGIBLE'],
    executionAuthorized:false,brokerCalls:0};
   await db.query(`UPDATE mkd_paper_cycle_runs SET status='BLOCKED',finished_at=now(),order_count=0,
    details=$2::jsonb WHERE business_day=$1`,[businessDay,JSON.stringify(details)]);
   await db.query('COMMIT');
   return {status:'BLOCKED',businessDay,orderCount:0,initialCash:500,cash:null,
    reasons:details.reasons,executionAuthorized:false,brokerCalls:0};
  }
  const settings=await db.query("SELECT key,value FROM settings WHERE key IN ('initial_cash','paper_only')");
  const config=Object.fromEntries(settings.rows.map(x=>[x.key,x.value]));
  if(config.paper_only!=='true'||Number(config.initial_cash)!==500)throw Error('PAPER_ACCOUNT_CONFIGURATION_INVALID');
  const instrumentRows=await db.query(`SELECT id,symbol,currency FROM instruments ORDER BY id`);
  const instrumentBySymbol=new Map(instrumentRows.rows.map(x=>[x.symbol,{id:Number(x.id),currency:x.currency}]));
  const readOrders=()=>db.query(`SELECT i.symbol,i.currency,o.side,o.qty::float8 AS qty,
    o.price::float8 AS price,o.fee::float8 AS fee FROM orders o JOIN instruments i ON i.id=o.instrument_id
    ORDER BY o.id`);
  const ledger=computeLedger((await readOrders()).rows,500);
  const beforeExits=ledger.cash;
  const stops=await db.query(`SELECT s.instrument_id,i.symbol,s.initial_stop::float8 AS initial_stop,
    s.current_stop::float8 AS current_stop,s.entry_price::float8 AS entry_price,
    s.peak_price::float8 AS peak_price,
    entry.fill_day::text AS entry_day,entry.mkd_instrument_id AS entry_iid,entry.mic AS entry_mic,
    (SELECT MAX(e.day)::text FROM paper_stop_evaluations e WHERE e.instrument_id=s.instrument_id) AS last_eval
    FROM risk_stops s JOIN instruments i ON i.id=s.instrument_id
    LEFT JOIN LATERAL (SELECT fill_day,mkd_instrument_id,mic FROM mkd_paper_trade_events
     WHERE instrument_id=s.instrument_id AND side='BUY' ORDER BY order_id DESC LIMIT 1) entry ON true
    FOR UPDATE OF s`);
  const stopSymbols=new Set(stops.rows.map(x=>x.symbol));
  for(const [symbol,qty] of ledger.positions)if(qty>0&&!stopSymbols.has(symbol))
   throw Error('OPEN_POSITION_STOP_MISSING:'+symbol);
  let orderCount=0;const exits=[],holds=[];
  async function evaluateStop(stop,row,qty,bar){
    const symbol=row.symbol;
    const outcome=evaluatePaperBar({entry:Number(stop.entry_price),initialStop:Number(stop.initial_stop),
     currentStop:Number(stop.current_stop),peakPrice:Number(stop.peak_price),bar,
     estimatedRoundTripCostsPerShare:(Number(stop.entry_price)+2*fee/qty)/(1-PAPER_EXIT_SLIPPAGE)-Number(stop.entry_price)});
    if(outcome.action==='EXIT'){
     const fill=round(outcome.fill),feeAmount=fee;
     const order=await db.query(`INSERT INTO orders(instrument_id,side,qty,price,fee,stop,mode)
      VALUES($1,'SELL',$2,$3,$4,$5,'PAPER') RETURNING id`,[stop.instrument_id,qty,fill,feeAmount,Number(stop.current_stop)]);
     await writeTradeEvent(db,{orderId:order.rows[0].id,instrumentId:stop.instrument_id,
      row,side:'SELL',signalDay:null,fillDay:bar.day,scan});
     await db.query('DELETE FROM risk_stops WHERE instrument_id=$1',[stop.instrument_id]);
     await db.query(`INSERT INTO paper_stop_evaluations(instrument_id,day,action,simulated_price)
      VALUES($1,$2,'EXIT',$3) ON CONFLICT DO NOTHING`,[stop.instrument_id,bar.day,fill]);
     ledger.cash=round(ledger.cash+qty*fill-feeAmount);ledger.positions.delete(symbol);
     orderCount++;exits.push({symbol,orderId:order.rows[0].id,day:bar.day,fill,reason:outcome.reason,quality:row.qualityStatus,
      qty,reference:outcome.reference,fee:feeAmount,slippage:qty*(outcome.reference-fill),
      netPnl:round((fill-Number(stop.entry_price))*qty-2*fee),observedAt:bar.observedAt,
      gap:outcome.reason==='GAP_THROUGH_STOP',recordedBusinessDay:businessDay});
     return true;
    }
    await db.query(`UPDATE risk_stops SET current_stop=$1,peak_price=$2,updated_at=now() WHERE instrument_id=$3`,
     [outcome.nextStop,outcome.peakPrice,stop.instrument_id]);
    await db.query(`INSERT INTO paper_stop_evaluations(instrument_id,day,action)
     VALUES($1,$2,'HOLD') ON CONFLICT DO NOTHING`,[stop.instrument_id,bar.day]);
    stop.current_stop=round(outcome.nextStop);stop.peak_price=round(outcome.peakPrice);
    holds.push({symbol,day:bar.day,stop:stop.current_stop,previousStop:outcome.stopBeforeBar,mode:outcome.mode});
    return false;
  }
  for(const stop of stops.rows){
   const symbol=stop.symbol,row=rowsBySymbol.get(symbol);
   const qty=ledger.positions.get(symbol)??0;
   if(qty<=0)continue;
   if(!rowDataReady(row,scan.dataMode,scan.asOf))throw Error('OPEN_POSITION_DATA_BLOCKED:'+symbol);
   if(stop.entry_iid!==row.instrumentId||stop.entry_mic!==row.mic||
      !stop.last_eval||!stop.entry_day||stop.last_eval<stop.entry_day||stop.last_eval>row.expectedLatestSession)
    throw Error('OPEN_POSITION_IDENTITY_OR_EVALUATION_MISMATCH:'+symbol);
   const bars=row.bars.filter(b=>validDay(b.day)&&b.day<=businessDay&&(!stop.last_eval||b.day>stop.last_eval))
    .sort((a,b)=>a.day.localeCompare(b.day));
   for(const bar of bars){
    if(await evaluateStop(stop,row,qty,bar))break;
   }
  }

  const dashboardPositions=[...ledger.positions].map(([symbol])=>({symbol}));
  let marketValue=0;
  for(const [symbol,qty] of ledger.positions){
   const row=rowsBySymbol.get(symbol),instrument=instrumentBySymbol.get(symbol);
   if(!instrument||instrument.currency!=='EUR'||!rowDataReady(row,scan.dataMode,scan.asOf))throw Error('OPEN_POSITION_MARK_BLOCKED:'+symbol);
   const bar=[...row.bars].filter(x=>x.day<=businessDay).sort((a,b)=>a.day.localeCompare(b.day)).at(-1);
   if(!bar||!provenanceOk(bar)&&scan.dataMode==='MKD_CERTIFIED'||
      scan.dataMode==='MKD_STAGED_PAPER'&&!stagedTraceOk(bar))throw Error('OPEN_POSITION_MARK_PROVENANCE_BLOCKED:'+symbol);
   if(bar.day!==row.expectedLatestSession)throw Error('OPEN_POSITION_MARK_NOT_LAST_MIC_SESSION:'+symbol);
   const value=round(qty*bar.close);marketValue=round(marketValue+value);
  }
  const equity=round(ledger.cash+marketValue);
  const dashboard={initial:500,cash:ledger.cash,equity,positions:dashboardPositions};
  // The target session's close must never determine a simulated opening size.
  const openingReferences=new Map([...previous].map(([symbol,p])=>
   [symbol,rowsBySymbol.get(symbol)?.bars?.find(x=>x.day===p.session)?.open??NaN]));
  const screened=screenPaperCandidates(scan,dashboard,{asOf:businessDay,benchmarkDay:benchmark.latest,fee,
   useMicCalendar:true,expectedBenchmarkDay:benchmark.expectedLatestSession,openingReferences});
  const buys=[],noFillReasons=[],pending=[];
  if(screened.orderWindowOpen&&scan.paperEligible){
   let unreserved=ledger.cash;
   const priorities=new Map([...previous.keys()].map((symbol,index)=>[symbol,index]));
   const ordered=[...screened.candidates].sort((a,b)=>
    (priorities.get(a.symbol)??Infinity)-(priorities.get(b.symbol)??Infinity));
   for(const candidate of ordered){
    if(!candidate.eligible){
     const priorIntent=previous.get(candidate.symbol);
     if(priorIntent&&(!Number.isFinite(openingReferences.get(candidate.symbol))||
        businessDay!==publicationDay(priorIntent.session)))
      noFillReasons.push({symbol:candidate.symbol,reason:'PENDING_EXPIRED'});
     continue;
    }
    if(!candidate.orderAllowed){noFillReasons.push({symbol:candidate.symbol,
     reason:(candidate.orderReasons??[]).join(',')||'ORDER_WINDOW_CLOSED'});continue;}
    if(candidate.currency!=='EUR'){noFillReasons.push({symbol:candidate.symbol,reason:'CURRENCY_NOT_SUPPORTED'});continue;}
    const row=rowsBySymbol.get(candidate.symbol),instrument=instrumentBySymbol.get(candidate.symbol);
    if(!instrument||instrument.currency!=='EUR'||!rowDataReady(row,scan.dataMode,scan.asOf)){
     const reasons=[];
     if(!instrument)reasons.push('LOCAL_INSTRUMENT_NOT_FOUND');
     else if(instrument.currency!=='EUR')reasons.push('LOCAL_CURRENCY_NOT_EUR');
     reasons.push(...explainMkdPaperRowDataGate(row,scan.dataMode,scan.asOf));
     noFillReasons.push({symbol:candidate.symbol,reason:'CANDIDATE_DATA_OR_LOCAL_IDENTITY_BLOCKED',
      reasons:[...new Set(reasons)]});continue;
    }
    const signalDay=candidate.signalDay;
    const firstAfter=[...row.bars].filter(b=>b.day>signalDay).sort((a,b)=>a.day.localeCompare(b.day))[0];
    // Never backfill a missed opening: only the first post-signal session may fill.
    const session=firstOpenByMic?.[row.mic],previousOrder=previous.get(row.symbol);
    if(!previousOrder && !firstAfter && session && session.signalDay===signalDay &&
      session.day===businessDay && session.day>signalDay &&
      validTimestamp(session.openAt) && session.openAt.slice(0,10)===session.day &&
      Date.parse(scan.asOf)<Date.parse(session.openAt) &&
      Date.now()<Date.parse(session.openAt) && row.last.day===signalDay &&
      candidate.quantity>0){
     if(ledger.positions.size+pending.length>=4){
      noFillReasons.push({symbol:row.symbol,reason:'MAX_POSITIONS'});continue;
     }
     const budget=sizeOpening({fractional:fractionsEnabled(),cash:unreserved,reference:candidate.quotePrice,stop:candidate.stop,fee});
     if(!budget.eligible){
      noFillReasons.push({symbol:row.symbol,reason:budget.reason});continue;
     }
     const terms=openingTerms({cash:unreserved,reference:candidate.quotePrice,stop:candidate.stop,fee,fractional:fractionsEnabled()});
     if(!terms){noFillReasons.push({symbol:row.symbol,reason:'INVALID_OPENING_LIMIT'});continue;}
     unreserved=budget.cashRemaining;
     pending.push({symbol:row.symbol,iid:row.instrumentId,mic:row.mic,
      session:session.day,openAt:session.openAt,signalDay,stop:candidate.stop,terms,
      quantity:budget.quantity,asOf:scan.asOf,reference:candidate.quotePrice,
      expiresOn:publicationDay(session.day),plannedLoss:budget.maxPlannedLoss});
     noFillReasons.push({symbol:row.symbol,reason:'PENDING_VERIFIED_NEXT_OPEN'});continue;
    }
    if(!firstAfter){noFillReasons.push({symbol:candidate.symbol,reason:'FIRST_POST_SIGNAL_SESSION_NOT_AVAILABLE'});continue;}
    const rejection=checkCommitment({intent:previousOrder,session,bar:firstAfter,row,signalDay,
     stop:candidate.stop,committedAt:recorded?.finished_at,asOf:scan.asOf,businessDay});
    if(rejection){noFillReasons.push({symbol:candidate.symbol,reason:rejection,firstSession:firstAfter.day});continue;}
    if(!provenanceOk(firstAfter)&&scan.dataMode==='MKD_CERTIFIED'||
      scan.dataMode==='MKD_STAGED_PAPER'&&!stagedTraceOk(firstAfter)){
     noFillReasons.push({symbol:candidate.symbol,reason:'FIRST_POST_SIGNAL_SESSION_PROVENANCE_BLOCKED'});continue;
    }
    const sizing=sizeOpening({fractional:fractionsEnabled(),cash:Math.min(beforeExits,ledger.cash),
     reference:firstAfter.open,stop:candidate.stop,fee});
    if(!sizing.eligible){noFillReasons.push({symbol:candidate.symbol,reason:sizing.reason});continue;}
    const {price,initialStop:stop}=sizing;
    const quantity=previousOrder.quantity;
    if(!Number.isFinite(quantity)||!Number.isSafeInteger(Math.round(quantity*1e6))||
       round(quantity)!==quantity||quantity<=0||(!fractionsEnabled()&&!Number.isInteger(quantity))||
       sizing.quantity<quantity||!acceptsOpening(previousOrder,price,fee,fractionsEnabled())){
     noFillReasons.push({symbol:candidate.symbol,reason:'PENDING_SIZE_CHANGED',allowedQuantity:sizing.quantity,
      reservedQuantity:quantity,plannedLoss:quantity*(price-sizing.stopFill)+2*fee});continue;
    }
    if(ledger.positions.has(candidate.symbol)||ledger.positions.size>=4){
     noFillReasons.push({symbol:candidate.symbol,reason:ledger.positions.has(candidate.symbol)?'ALREADY_HELD':'MAX_POSITIONS'});continue;
    }
    const cost=round(quantity*price+fee);
    if(cost>ledger.cash+1e-8){noFillReasons.push({symbol:candidate.symbol,reason:'INSUFFICIENT_CASH'});continue;}
    const order=await db.query(`INSERT INTO orders(instrument_id,side,qty,price,fee,stop,mode)
     VALUES($1,'BUY',$2,$3,$4,$5,'PAPER') RETURNING id`,
     [instrument.id,quantity,price,fee,stop]);
    await writeTradeEvent(db,{orderId:order.rows[0].id,instrumentId:instrument.id,row,
     side:'BUY',signalDay,fillDay:firstAfter.day,scan});
    await db.query(`INSERT INTO risk_stops(instrument_id,initial_stop,current_stop,entry_price,peak_price)
     VALUES($1,$2,$2,$3,$3)`,[instrument.id,stop,price]);
    ledger.cash=round(ledger.cash-cost);ledger.positions.set(candidate.symbol,quantity);
    orderCount++;buys.push({symbol:candidate.symbol,orderId:order.rows[0].id,qty:quantity,
     price,fillDay:firstAfter.day,signalDay,stop,quality:row.qualityStatus,
     executionModel:'DELAYED_EOD_OPEN_SIMULATION',recordedBusinessDay:businessDay,
     asOf:scan.asOf,committedAt:recorded.finished_at,openAt:session.openAt,terms:previousOrder.terms,
     firstAvailableAt:firstAfter.firstAvailableAt,observedAt:firstAfter.observedAt,
     reference:firstAfter.open,fee,slippage:quantity*(price-firstAfter.open),
     plannedLoss:quantity*(price-sizing.stopFill)+2*fee,
     warning:row.paperWarning??scan.paperWarning??null});
    // A verified open precedes this session's intraday low. Do not silently
    // skip a stop hit just because this is the initial valuation.
    await evaluateStop({instrument_id:instrument.id,entry_price:price,initial_stop:stop,
     current_stop:stop,peak_price:price},row,quantity,firstAfter);
   }
  }
  const reconciled=computeLedger((await readOrders()).rows,500);
  if(ledger.cash< -1e-7||ledger.positions.size>4||Math.abs(reconciled.cash-ledger.cash)>1e-6||
    ledger.positions.size!==reconciled.positions.size||
    [...ledger.positions].some(([key,value])=>reconciled.positions.get(key)!==value))throw Error('PAPER_PORTFOLIO_INVARIANT_FAILED');
  // Rebuild marks after entry from the same frozen MKD rows; entry bar is valid for end-of-day valuation.
  const finalMarks=[];marketValue=0;
  for(const [symbol,qty] of ledger.positions){
   const row=rowsBySymbol.get(symbol),instrument=instrumentBySymbol.get(symbol);
   if(!instrument||!rowDataReady(row,scan.dataMode,scan.asOf))throw Error('NEW_POSITION_MARK_BLOCKED:'+symbol);
   const bar=[...row.bars].filter(x=>x.day<=businessDay).sort((a,b)=>a.day.localeCompare(b.day)).at(-1);
   if(!bar||scan.dataMode==='MKD_CERTIFIED'&&!provenanceOk(bar)||
      scan.dataMode==='MKD_STAGED_PAPER'&&!stagedTraceOk(bar))throw Error('NEW_POSITION_MARK_PROVENANCE_BLOCKED:'+symbol);
   if(bar.day!==row.expectedLatestSession)throw Error('NEW_POSITION_MARK_NOT_LAST_MIC_SESSION:'+symbol);
   // The SQL constraint and portfolio ledger use the same decimal product.
   const value=(await db.query('SELECT round($1::numeric * $2::numeric,6)::float8 AS value',
    [qty,bar.close])).rows[0].value;
   marketValue=round(marketValue+value);
   finalMarks.push({symbol,qty,bar,instrument,value});
  }
  const finalEquity=round(ledger.cash+marketValue);
  const portfolioQuality=scan.dataMode==='MKD_CERTIFIED'?'valid':'staged_unverified';
  await db.query(`INSERT INTO mkd_paper_valuation_runs(business_day,cash_eur,market_value_eur,equity_eur,
   source,data_mode,quality_status,certified,providers)
   VALUES($1,$2,$3,$4,'MKD',$5,$6,$7,$8) ON CONFLICT(business_day) DO UPDATE SET
   cash_eur=EXCLUDED.cash_eur,market_value_eur=EXCLUDED.market_value_eur,equity_eur=EXCLUDED.equity_eur,
   source=EXCLUDED.source,data_mode=EXCLUDED.data_mode,quality_status=EXCLUDED.quality_status,
   certified=EXCLUDED.certified,providers=EXCLUDED.providers`,
   [businessDay,ledger.cash,marketValue,finalEquity,scan.dataMode,portfolioQuality,scan.certified===true,
    [...new Set(finalMarks.map(x=>x.bar.provider).filter(x=>typeof x==='string'&&x.length>0))]]);
  for(const mark of finalMarks){
   const bar=mark.bar;
   const provider=bar.provider;
   const revision=bar.revision;
   const publishedAt=bar.publishedAt;
   const availableAt=bar.firstAvailableAt;
   await db.query(`INSERT INTO mkd_paper_position_marks(business_day,instrument_id,symbol,quantity,close,
    market_value_eur,session_day,quality_status,provider,revision,published_at,first_available_at,observed_at,source_close)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(business_day,instrument_id) DO UPDATE
    SET quantity=EXCLUDED.quantity,close=EXCLUDED.close,source_close=EXCLUDED.source_close,market_value_eur=EXCLUDED.market_value_eur,
    session_day=EXCLUDED.session_day,quality_status=EXCLUDED.quality_status,provider=EXCLUDED.provider,
    revision=EXCLUDED.revision,published_at=EXCLUDED.published_at,
    first_available_at=EXCLUDED.first_available_at,observed_at=EXCLUDED.observed_at`,
    [businessDay,mark.instrument.id,mark.symbol,mark.qty,bar.close,mark.value,bar.day,bar.qualityStatus,
     provider,revision,publishedAt,availableAt,bar.observedAt,bar.close]);
  }
  const intents=intentHistory({previous,pending,buys,noFillReasons,candidates:screened.candidates});
  const details={dataMode:scan.dataMode,certified:scan.certified===true,intents,
   executionModel:'DELAYED_EOD_OPEN_SIMULATION',entrySlippage:PAPER_ENTRY_SLIPPAGE,exitSlippage:PAPER_EXIT_SLIPPAGE,
   warning:scan.paperWarning??null,screened:screened.candidates.length,
   eligible:screened.eligibleCount,buys,exits,holds,pending,
   signalWeekExpected:screened.signalWeekExpected,benchmarkDay:screened.benchmarkDay,
   benchmarkFresh:screened.benchmarkFresh,cash:ledger.cash,equity:finalEquity,
   positionsOpen:ledger.positions.size,orderWindowOpen:screened.orderWindowOpen,
   weekendResearchOnly:screened.weekendResearchOnly,
   paperCandidates:screened.candidates.map(candidate=>{
    const buy=buys.find(x=>x.symbol===candidate.symbol);
    const noFill=noFillReasons.find(x=>x.symbol===candidate.symbol);
    return {...candidate,executionStatus:buy?'BUY_EXECUTED':noFill?'NOT_EXECUTED':
      candidate.eligible?'NO_ORDER':'BLOCKED',
     executionReason:(noFill?[noFill.reason,...(noFill.reasons??[])].join(': '):(candidate.reasons??[]).join(','))||null};
   }),
   noFillReasons,
   blocked:screened.candidates.filter(x=>!x.eligible).map(x=>({symbol:x.symbol,reasons:x.reasons})),
   executionAuthorized:false,brokerCalls:0};
  await db.query(`UPDATE mkd_paper_cycle_runs SET status='SUCCESS',finished_at=clock_timestamp(),order_count=$2,
   details=$3::jsonb WHERE business_day=$1`,[businessDay,orderCount,JSON.stringify(details)]);
  await db.query('COMMIT');
  return {status:'SUCCESS',businessDay,orderCount,cash:ledger.cash,equity:finalEquity,
   positions:ledger.positions.size,buys,exits,holds,intents,screened:screened.candidates.length,
   eligible:screened.eligibleCount,noFillReasons,certified:scan.certified===true,warning:scan.paperWarning??null,
   executionAuthorized:false,brokerCalls:0};
 }catch(error){
  await db.query('ROLLBACK').catch(()=>{});throw error;
 }
}
