'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
type Signal={id:number;symbol:string;name:string;currency:string;status:string;last:{day:string;close:number}|null};
type Position={unrealizedPnl?:number;residualRisk?:number;stopFill?:number;stopNetPnl?:number;estimatedExitFee?:number;marketValue?:number;closePrecision?:string;sourceClose?:string|null;id:number;symbol:string;name:string;qty:number;avg:number;last:number|null;quoteDate:string|null;stop:number|null;alert:string};
type Order={id:number;stop?:string|null;symbol:string;side:string;qty:number;price:number;fee:number;created_at:string};
type MkdPaperCycle={business_day:string;status:string;order_count:number;details:Record<string,unknown>;
 cash_eur:number|null;market_value_eur:number|null;equity_eur:number|null;data_mode:string|null;
 quality_status:string|null;certified:boolean|null;providers:string[];executionAuthorized:false;brokerCalls:0;
 paperOnly:true;paperEnabled:boolean;marks:{symbol:string;quantity:number;close:number;session_day:string;
  quality_status:string;provider:string|null;revision:number|null;published_at:string|null;
  first_available_at:string|null;observed_at:string|null}[];
 events:{decision_at:string|null;price_at:string|null;received_at:string;booked_at:string;validation_as_of:string|null;
  reference_price:number|null;price_limit:number|null;opening_policy:string|null;exit_reason:string|null;realized_net_pnl:number|null;order_id:string;mic:string;quantity:number;price:number;stop:number|null;fee:number;planned_loss_eur:number|null;slippage_eur:number|null;
  side:string;symbol:string;signal_day:string|null;fill_day:string;quality_status:string;
  data_mode:string;certified:boolean;provider:string;revision:number;published_at:string;
  first_available_at:string;observed_at:string;created_at:string;warning:string|null}[]};
type UniverseBatch={id:string;name:string;symbols:string[];instruments:{symbol:string;name:string;bars:number;last_day:string|null}[]};
type Scan={id:number|string;symbol:string;name:string;currency?:string;signal:string;stage?:string;stageRank?:number;setupScore?:number;watchScore?:number|null;watchStatus?:string;provisional?:boolean;currentResistance?:number|null;distanceToResistancePct?:number|null;watchReasons?:string[];reasons?:string[];distanceFromMaPct?:number;resistanceDistancePct?:number;maSlope6Pct?:number;priorDeclinePct?:number;eligible:boolean;last:{day:string;close:number}|null;ma30?:number;volumeRatio?:number;relativeStrength?:number;priorHigh?:number;source?:string;provider?:string|null;providerAvailable?:boolean;qualityStatus?:string;coverage?:{barCount:number;firstDay:string|null;lastDay:string|null};exclusionReason?:string;paperEligible?:boolean};
type ScanSummary={persisted?:boolean;finishedAt?:string;businessDay?:string;unavailable?:string;checkedInstruments?:number;mode?:string;source?:string;asOf?:string;start?:string;end?:string;counts?:{total:number;eligible:number;excluded:number;byReason:Record<string,number>};benchmarks?:Record<string,{symbol:string;qualityStatus:string;latest:string|null;barCount:number;error:string|null}>};
type WindowStats={weeks:number;warmupWeeks:number;available:boolean;returnPct:number;grossReturnPct:number;costDragPct:number;benchmarkPct:number|null;annualizedPct:number|null;
 maxDrawdownPct:number;sharpe:number|null;sortino:number|null;profitFactor:number|null;executions:number;winRatePct:number|null;
 averageHoldingWeeks:number|null;exposurePct:number;turnoverPct:number;fees:number;slippage:number};
const displayMetric=(v:number|null)=>v==null?'—':v.toLocaleString('fr-FR',{maximumFractionDigits:2});
type PortfolioBacktest={windows?:WindowStats[];initialCash:number;finalCash:number;finalEquity:number;returnPct:number;tradeCount:number;maxDrawdownPct:number;winRatePct:number|null;holdWeeks:number;symbolsAnalyzed:number;equityCurve:{week:string;cash:number;equity:number;openPositions:number}[];trades:{symbol:string;signalWeek:string;entryWeek:string;exitWeek:string;quantity:number;pnl:number;exitReason:string}[];skipped:{symbol:string;week?:string;reason:string}[];positionsOpen:string[];periods:{name:string;from:string|null;to:string|null;weeks:number;returnPct:number|null;trades:number}[];assumptions:string[]};
type PaperCandidate={id:number|string;symbol:string;name:string;signal:string;signalWeek:string|null;quoteDay:string|null;quotePrice:number|null;stop:number|null;relativeStrength:number|null;volumeRatio:number|null;quantity:number;maxPlannedLoss:number|null;fee:number;eligible:boolean;orderAllowed:boolean;orderReasons:string[];reasons:string[];executionStatus?:string;executionReason?:string|null};
type PaperCandidates={mode:string;source?:string;automatic?:boolean;status?:string;businessDay?:string|null;dataMode?:string|null;certified?:boolean;warning?:string|null;paperEnabled?:boolean;executionAuthorized?:false;reportComplete?:boolean;reportBlockReason?:string|null;screened?:number;orderCount?:number;asOf:string;benchmarkDay:string|null;benchmarkFresh:boolean;eligibleCount:number;cash:number;positionsOpen:number;orderWindowOpen:boolean;weekendResearchOnly:boolean;signalWeekExpected:string|null;candidates:PaperCandidate[];limitations:string[];blockReasons?:string[];noFillReasons?:{symbol?:string;reason:string}[]};
type IndexCoverage={status:string;priorFriday?:string;indices:{index_code:string;snapshot_day:string;constituents:number;with_history:number;with_three_years:number;with_friday_close:number;fridayCoveragePct:number;readyForWeekendReview:boolean;currencies:Record<string,number>}[]};
type MarketStatus={source:string;dataState:string;latestDay:string|null;scheduler:{active:boolean;state:'ACTIVE'|'ABSENT'};activeJobCount:number;staleRunningRecordCount:number;coverage:{instruments:number;with_history:number;needing_history:number;recent:number;latest_day:string|null};jobs:{job_type:string;business_day:string;status:string;presentedStatus:string;succeeded_symbols:number;failed_symbols:number;attempted_symbols:number;message:string|null;started_at:string;finished_at:string|null}[];schedule:{timezone:string;eur:string;usd:string}};
type Dashboard={mode:string;initial:number;cash:number;equity:number|null;valuationStatus:string;signals:Signal[];positions:Position[];orders:Order[];mkdPaperCycle:MkdPaperCycle|null;error?:string};
const parisTime=(v:string|null)=>v?new Date(v).toLocaleString('fr-FR',{timeZone:'Europe/Paris',dateStyle:'short',timeStyle:'medium'}):'non documenté';
const euro=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
const six=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('fr-FR',{minimumFractionDigits:6,maximumFractionDigits:6});
const exactEuro=(n:number|null|undefined)=>n==null?'—':six(n)+' €';
const markPrice=(p:Position)=>p.last==null?'—':p.sourceClose?p.sourceClose.replace('.',',')+' €':exactEuro(p.last);

export default function Home(){
 const [tab,setTab]=useState(0),[data,setData]=useState<Dashboard|null>(null),[scans,setScans]=useState<Scan[]>([]),[scanSummary,setScanSummary]=useState<ScanSummary|null>(null),[token,setToken]=useState(''),[message,setMessage]=useState('');
 const [paperCandidates,setPaperCandidates]=useState<PaperCandidates|null>(null),[paperError,setPaperError]=useState(''),[paperBusy,setPaperBusy]=useState(false),[paperOrderBusy,setPaperOrderBusy]=useState(false);
 const [marketStatus,setMarketStatus]=useState<MarketStatus|null>(null);
 const [indexCoverage,setIndexCoverage]=useState<IndexCoverage|null>(null);
 const [lot,setLot]=useState("actuel-fraction");
 const [latest,setLatest]=useState('');
 const [researchSource,setResearchSource]=useState('');
 const [portfolioHorizon,setPortfolioHorizon]=useState(12),[portfolioBacktest,setPortfolioBacktest]=useState<PortfolioBacktest|null>(null),[portfolioBacktestError,setPortfolioBacktestError]=useState(''),[portfolioBusy,setPortfolioBusy]=useState(false);
 const [syncBusy,setSyncBusy]=useState(false),[batches,setBatches]=useState<UniverseBatch[]>([]),[batchIndex,setBatchIndex]=useState(0),[screenView,setScreenView]=useState<'TOP'|'PHASE2'|'PHASE1'|'OTHER'|'MISSING'>('TOP');
 async function load(){
  const get=async(path:string)=>{
   const response=await fetch(path,{cache:'no-store'});
   if(!response.ok)throw Error('API indisponible');
   return response.json();
  };
  await Promise.all([
   get('/api/dashboard').then(setData).catch(()=>{setData(null);setMessage('Portefeuille indisponible')}),
   get('/api/scanner?snapshot=latest').then(scanned=>{
    setScans(Array.isArray(scanned.results)?scanned.results:[]);setScanSummary(scanned);
   }).catch(()=>{setScanSummary(null);setScans([]);setMessage('Scanner indisponible')}),
   get('/api/universe').then(u=>setBatches(Array.isArray(u.batches)?u.batches:[]))
    .catch(()=>setBatches([]))
  ]);
 }
 async function loadPaperCandidates(){
  setPaperBusy(true);setPaperError('');
  try{
   const response=await fetch('/api/paper-candidates',{cache:'no-store'});
   const result=await response.json();
   if(!response.ok)throw Error(result.error||'Sélection indisponible');
   setPaperCandidates(result);
  }catch(e){setPaperCandidates(null);setPaperError(String(e))}
  finally{setPaperBusy(false)}
 }
 async function buyPaper(x:PaperCandidate){
  if(paperCandidates?.source==='MKD_PAPER')return;
  if(!x.eligible||!x.orderAllowed||x.quantity<1||paperOrderBusy)return;
  if(!confirm('Confirmer un achat FICTIF de '+x.quantity+' × '+x.symbol+
   ' au dernier cours enregistré du '+x.quoteDay+' ('+euro(x.quotePrice)+
   '), stop '+euro(x.stop)+' et frais '+euro(x.fee)+
   ' ? Ce n’est PAS un cours de marché en direct.'))return;
  setPaperOrderBusy(true);
  try{
   const r=await fetch('/api/local-actions',{method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'buy',symbol:x.symbol})});
   const data=await r.json();
   setMessage(r.ok?'Achat fictif confirmé : '+data.quantity+' × '+x.symbol+
    ' au cours indicatif enregistré du '+data.referenceDay:
    'Achat refusé : '+(data.error||'Données ou risque invalides'));
   await load();await loadPaperCandidates();
  }catch{setMessage('Achat fictif indisponible : API ou connexion')}
  finally{setPaperOrderBusy(false)}
 }
 async function loadMarketStatus(){
  try{
   const [r,u]=await Promise.all([
    fetch('/api/market/collection-status',{cache:'no-store'}),
    fetch('/api/market/universe-coverage',{cache:'no-store'})
   ]);
   if(r.ok)setMarketStatus(await r.json());
   if(u.ok)setIndexCoverage(await u.json());
  }catch{/* optional status and coverage if DB is unavailable */}
 }
 useEffect(()=>{void load();void loadPaperCandidates();void loadMarketStatus()},[]);
 async function syncYahoo(){
  const batch=batches[batchIndex];
  if(!batch?.symbols.length){setMessage('Aucun lot de surveillance disponible');return}
  setSyncBusy(true);setMessage('Import des historiques en cours...');
  try{
   const response=await fetch('/api/local-actions',{method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'sync',symbols:batch.symbols})});
   const result=await response.json();
   if(!response.ok){setMessage('Import bloqué : '+(result.detail||result.error||'Yahoo indisponible'));return}
   setMessage('Lot '+(batchIndex+1)+' importé : '+result.results.length+' instruments, '+result.total+' bougies journalières. Aucune transaction générée.');
   await load();
  }catch{setMessage('Import impossible : réseau ou API indisponible')}
  finally{setSyncBusy(false)}
 }
 async function syncAllYahoo(){
  if(!batches.length){setMessage('Aucun lot disponible');return}
  if(!confirm('Importer manuellement les '+batches.length+' lots Yahoo ? Chaque lot est limité à six instruments.'))return;
  setSyncBusy(true);
  let ok=0;
  try{
   for(const batch of batches){
    setMessage('Import Yahoo : lot '+(ok+1)+' / '+batches.length+'...');
    const r=await fetch('/api/local-actions',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({action:'sync',symbols:batch.symbols})});
    const result=await r.json();
    if(!r.ok)throw Error('Lot '+(ok+1)+' bloqué : '+(result.detail||result.error||'Échec'));
    ok++;
   }
   setMessage(ok+' lots Yahoo importés. Scanner et candidats recalculés.');
  }catch(e){setMessage('Import partiel : '+ok+' / '+batches.length+' lots terminés. '+String(e))}
  finally{setSyncBusy(false);await load();await loadPaperCandidates()}
 }
 async function loadPortfolioBacktest(weeks=portfolioHorizon,mode=lot){
  setPortfolioBusy(true);setPortfolioBacktestError('');
  try{
   const response=await fetch(mode.startsWith('actuel-')?'/api/portfolio-backtest?mode='+mode.slice(7)+'&weeks='+weeks:'/api/portfolio-archive?mode='+mode+'&weeks='+weeks,{cache:'no-store'});
   const data=await response.json();
   if(!response.ok)throw Error(data.error==='EUR benchmark stale'?'EXSA.DE est périmé dans la base locale. Les archives restent consultables.':data.error||'Simulation portefeuille indisponible');
   if(mode.startsWith('actuel-')){if(!data.historicalOnly||data.executionAuthorized!==false||data.mode!==mode.slice(7))throw Error('Simulation invalide');setLatest(data.latest);setResearchSource(data.source==='MKD'?(data.supplement?'MKD_FT':'MKD'):'LOCAL')}
   else if((!data.historicalOnly||data.asOf!=='2026-11-13'||data.mode!==mode||data.executionAuthorized!==false))throw Error('Archive invalide');
   setPortfolioBacktest(data.result);
  }catch(e){setPortfolioBacktest(null);setPortfolioBacktestError(String(e))}
  finally{setPortfolioBusy(false)}
 }
 const validScans=scans.filter(s=>typeof s.watchScore==='number' && s.watchStatus!=='UNAVAILABLE');
 const topScans=[...validScans].sort((a,b)=>(b.watchScore??0)-(a.watchScore??0)||a.symbol.localeCompare(b.symbol)).slice(0,5);
 const missingScans=scans.filter(s=>['NO_DATA','STALE_DATA','NO_BENCHMARK','STALE_BENCHMARK','INSUFFICIENT_HISTORY','INSUFFICIENT_BENCHMARK'].includes(s.signal));
 const visibleScans=screenView==='TOP'?topScans:scans.filter(s=>
   screenView==='PHASE2'?['PHASE2_BREAKOUT','PHASE2_EXTENDED'].includes(s.signal):
   screenView==='PHASE1'?['PHASE1_LATE','PHASE1_BASE'].includes(s.signal):
   screenView==='MISSING'?missingScans.includes(s):
   !['PHASE2_BREAKOUT','PHASE2_EXTENDED','PHASE1_LATE','PHASE1_BASE'].includes(s.signal) && !missingScans.includes(s));
 async function order(p:Position,side:'SELL'){
  if(!p.last)return;
  const q=Number(prompt('Quantité paper à vendre',String(p.qty)));
  if(!Number.isFinite(q)||q<=0||q>p.qty)return;
  if(!confirm('Confirmer la vente fictive de '+q+' × '+p.symbol+' ?'))return;
  const r=await fetch('/api/local-actions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sell',instrumentId:p.id,qty:q,price:p.last})});
  const j=await r.json();setMessage(j.ok?'Vente paper enregistrée':j.error||'Erreur');await load();
 }
 return <main>
  <header><div><h1>CTO Weinstein Trader</h1><small>{scanSummary?.source==='MKD_VERSIONED_READ_ONLY'?'Stratégie Weinstein · MarketDataHub en lecture seule · simulation interne':'Stratégie Weinstein · Yahoo Finance (cours non officiels) · simulation interne'}</small></div><span className="badge">PAPER ONLY</span></header>
  <nav><button className={tab===0?'active':''} onClick={()=>setTab(0)}>01 · Trades du matin</button><button className={tab===1?'active':''} onClick={()=>setTab(1)}>02 · Portefeuille</button><button className={tab===2?'active':''} onClick={()=>{setTab(2);void loadPortfolioBacktest()}}>03 · Backtest V4</button><button title="Recharge les données locales affichées, sans contacter Yahoo Finance" onClick={()=>{void load();void loadPaperCandidates();void loadMarketStatus();if(tab===2)void loadPortfolioBacktest()}}>Actualiser l’affichage</button></nav>
  
  {message&&<div className="notice" role="status">{message}</div>}
  {data?.error&&<div className="notice" role="alert">PostgreSQL indisponible : {data.error}</div>}
  {scanSummary?.source==='MKD_VERSIONED_READ_ONLY'&&<div className="notice" role="status">
   {scanSummary.unavailable?<strong>Scanner MKD indisponible · {scanSummary.businessDay} · {scanSummary.unavailable}</strong>:<>
    <strong>Dernier scan MKD enregistré · {scanSummary.businessDay}</strong> · terminé le {scanSummary.finishedAt&&new Date(scanSummary.finishedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris'})} à Paris.
    <p>{scanSummary.counts?.total??scans.length} instruments analysés · {scanSummary.checkedInstruments} contrôlés pour la fraîcheur · {scanSummary.counts?.excluded??scans.length} non qualifiés en recherche.</p>
    <p>La sélection PAPER utilise un cycle distinct. Actualiser relit le rapport enregistré sans relancer les calculs.</p>
   </>}
   <small>{Object.entries(scanSummary.benchmarks??{}).map(([currency,b])=>`${currency}: ${b.symbol} ${b.qualityStatus}, dernière séance ${b.latest??'absente'} (${b.barCount} barres)`).join(' · ')}</small>
  </div>}
  {data&&data.equity===null&&<div className="notice" role="alert">Valorisation indisponible · {data.valuationStatus}. Les positions restent affichées sans cours de substitution.</div>}
  {data?.mkdPaperCycle&&<div className="notice" role="status">
   <strong>Orchestration PAPER MKD · {data.mkdPaperCycle.status}</strong>
   <p>{data.mkdPaperCycle.business_day} · {data.mkdPaperCycle.order_count} ordre(s) fictif(s) · liquidités {euro(data.mkdPaperCycle.cash_eur)} · valorisation {euro(data.mkdPaperCycle.equity_eur)} · activation explicite {data.mkdPaperCycle.paperEnabled?'oui':'non'} · exécution réelle interdite.</p>
   {(data.mkdPaperCycle.quality_status==='staged_unverified'||data.mkdPaperCycle.details.dataMode==='MKD_STAGED_PAPER')&&<p><strong>staged_unverified — simulation PAPER uniquement, non certifiée.</strong> Le statut de MarketDataHub n’a pas été modifié.</p>}
   {!data.mkdPaperCycle.certified&&data.mkdPaperCycle.status==='SUCCESS'&&<p>Résultats simulés avec données non certifiées; ils ne sont pas mélangés à un backtest certifié.</p>}
   {Array.isArray(data.mkdPaperCycle.details?.reasons)&&<p>Blocages : {(data.mkdPaperCycle.details.reasons as string[]).join(' · ')}</p>}
   {Array.isArray(data.mkdPaperCycle.details.pending)&&data.mkdPaperCycle.details.pending.map(p=>
    <p key={p.symbol}><strong>{p.symbol} · intention en attente</strong> · {p.mic} · séance du {p.session} · {p.quantity} titre(s) réservés · stop {euro(p.stop)}. Aucune exécution confirmée. Le cours d’ouverture, la provenance et le risque restent à vérifier. La simulation utilise l’ouverture de la séance terminée après publication. Aucun constat en temps réel.</p>)}
   {Array.isArray(data.mkdPaperCycle.details.intents)&&data.mkdPaperCycle.details.intents.filter(p=>p.status!=='PENDING').map(p=>
    <p key={p.symbol+'-'+p.session}><strong>{p.symbol} · {p.status==='EXECUTED'?'exécution simulée différée':p.status==='CANCELLED'?'intention annulée':p.status==='EXPIRED'?'intention expirée':'intention invalidée'}</strong> · séance du {p.session} · {p.reason??('ordre '+p.orderId)}</p>)}
   {data.mkdPaperCycle.marks.length>0&&<small>Marquage : {data.mkdPaperCycle.marks.map(x=>`${x.symbol} ${x.quality_status} (${x.session_day}, ${x.provider??'provider absent'}, rev. ${x.revision??'absente'}, publié ${x.published_at??'absent'}, observé ${x.observed_at??'absent'})`).join(' · ')}</small>}
   {data.mkdPaperCycle.events.map((x,i)=><details className="paper-execution" key={x.order_id} open={i===0}>
    <summary>{x.symbol} · {x.side==='BUY'?'Achat':'Vente'} PAPER · {six(x.quantity)} titre(s) à {exactEuro(x.price)}</summary>
    <dl>
     <div><dt>Frais de cet ordre</dt><dd>{euro(x.fee)}</dd></div>
     <div><dt>Glissement inclus</dt><dd>{exactEuro(x.slippage_eur)}</dd></div>
     <div><dt>Stop à l’exécution</dt><dd>{exactEuro(x.stop)}</dd></div>
     {x.side==='BUY'&&<div><dt>Risque théorique initial</dt><dd>{exactEuro(x.planned_loss_eur)}</dd></div>}
    </dl>
    {x.side==='BUY'&&x.planned_loss_eur!=null&&<small>Frais aller-retour et glissements inclus. Un écart à l’ouverture peut dépasser ce risque.</small>}
    <small>Signal du {x.signal_day??'cycle de gestion'} · séance de référence du {x.fill_day} · {x.mic} · {x.provider} révision {x.revision} · {x.quality_status}.</small>
    {x.side==='BUY'?<>
     <p>Simulation expérimentale différée · heures de Paris</p>
     <dl>
      <div><dt>Décision · intention</dt><dd>{parisTime(x.decision_at)}</dd></div>
      <div><dt>Prix · ouverture historique</dt><dd>{parisTime(x.price_at)}</dd></div>
      <div><dt>Réception MKD</dt><dd>{parisTime(x.received_at)}</dd></div>
      <div><dt>Comptabilisation</dt><dd>{parisTime(x.booked_at)}</dd></div>
     </dl>
     <p>Ouverture de référence {x.reference_price==null?'non documentée':String(x.reference_price).replace('.',',')+' €'}. Coupure de validation du {parisTime(x.validation_as_of)}.</p>
     <small>Ce prix historique sert à simuler une intention antérieure. Il ne prouve aucune possibilité d’achat à ce cours lors de la réception ou de la comptabilisation.</small>
     <small>{x.opening_policy?'Plafond fixé avant ouverture, glissement inclus '+exactEuro(x.price_limit):'Aucun plafond de prix archivé avant ouverture. Le contrôle a posteriori peut favoriser les ouvertures moins chères.'}</small>
    </>:<p>Sortie simulée · {x.exit_reason} · reçu {parisTime(x.received_at)} · comptabilisé {parisTime(x.booked_at)} à Paris · net {exactEuro(x.realized_net_pnl)}</p>}
    <small>Publication {x.published_at} · première disponibilité {x.first_available_at}</small>
    {x.warning&&<small>{x.warning}</small>}
   </details>)}
  </div>}
  {data?.positions.filter(p=>p.marketValue!=null).map(p=><section key={p.symbol} className="paper-execution">
   <strong>{p.symbol} · dernière séance valorisée du {p.quoteDate}</strong>
   <dl>
    <div><dt>Résultat latent après frais d’achat</dt><dd>{exactEuro(p.unrealizedPnl)}</dd></div>
    <div><dt>Stop actuel</dt><dd>{exactEuro(p.stop)}</dd></div>
    <div><dt>Sortie au stop après glissement</dt><dd>{exactEuro(p.stopFill)}</dd></div>
    <div><dt>Risque résiduel depuis la valorisation</dt><dd>{exactEuro(p.residualRisk)}</dd></div>
    <div><dt>Résultat net au stop</dt><dd>{exactEuro(p.stopNetPnl)}</dd></div>
   </dl>
   <small>Simulation sur bougies journalières terminées, hors écart d’ouverture. Si le plus bas atteint le stop, vente totale au stop ou à l’ouverture si elle est inférieure. Glissement de 0,1 % et frais de sortie de {euro(p.estimatedExitFee)} inclus. Un relèvement ne prend effet qu’à la séance suivante.</small>
  </section>)}
  <div className="cards"><article><small>Capital initial fictif</small><h2>{euro(data?.initial)}</h2></article><article><small>Liquidités paper</small><h2>{euro(data?.cash)}</h2></article><article><small>Valorisation indicative</small><h2>{euro(data?.equity)}</h2></article></div>
  {tab===0?<section><h2>Trades du matin</h2><p className="muted">Détection Weinstein des entrées confirmées en phase 2 et suivi des bases de fin de phase 1; une base n’est pas un signal d’achat. Les ordres PAPER sont produits uniquement par le cycle automatique après validation des contrôles d’identité, provenance, séance, fraîcheur et risque. Aucune exécution réelle n’est possible.</p><div className="table" style={{padding:16,marginBottom:16}}>
    <h3>Univers de surveillance — {scanSummary?.counts?.total??marketStatus?.coverage.instruments??'—'} instruments</h3>
    <p className="muted">{scanSummary?.source==='MKD_VERSIONED_READ_ONLY'?'Scanner raccordé aux endpoints MKD versionnés en lecture seule. La couverture, la qualité et les exclusions apparaissent dans le tableau. La source MKD observée n’autorise pas d’ordre tant que sa provenance reste incomplète.':'Collecte quotidienne et surveillance selon les sources gratuites configurées. Aucun compte de courtage.'}</p>
    {scanSummary&&scanSummary.source!=='MKD_VERSIONED_READ_ONLY'&&<><label>Lot à synchroniser
      <select value={batchIndex} onChange={e=>setBatchIndex(Number(e.target.value))} style={{margin:10,padding:8}}>
       {batches.map((b,i)=><option key={b.id} value={i}>{b.name} ({b.symbols.length} titres)</option>)}
      </select>
    </label>
    <p className="muted">{batches[batchIndex]?.instruments.map(i=>i.name+' ('+i.symbol+')'+(i.bars?' · '+i.bars+' séances':' · À importer')).join(' · ')||'Chargement des lots...'}</p>
    <button disabled={syncBusy||!batches[batchIndex]} onClick={()=>void syncYahoo()}>
      {syncBusy?'Synchronisation en cours...':'Importer ce lot Yahoo'}
    </button>
    <button disabled={syncBusy||!batches.length} onClick={()=>void syncAllYahoo()} style={{marginLeft:10}}>
      {syncBusy?'Import en cours…':'Importer tous les lots (manuel)'}
    </button>
    <p className="muted">Chaque import est atomique pour le lot sélectionné. Si un symbole échoue, aucune donnée de ce lot n'est écrite. Source Yahoo non officielle ; usage personnel et conditions du fournisseur à respecter.</p>
    </>}
   </div>
   {marketStatus&&<div className="chart-panel">
    <h3>Historique local PostgreSQL — distinct du scanner MKD</h3>
    <p>Instruments suivis : <strong>{marketStatus.coverage.instruments}</strong> · Historiques suffisants : <strong>{marketStatus.coverage.with_history}</strong> · Historiques à compléter : <strong>{marketStatus.coverage.needing_history}</strong> · Cours récents : <strong>{marketStatus.coverage.recent}</strong></p>
    <div className="notice" role={marketStatus.dataState==='STALE_OR_NO_RECENT_DATA'?'alert':'status'}>
     {marketStatus.dataState==='STALE_OR_NO_RECENT_DATA'
      ?`Données locales périmées : ${marketStatus.coverage.recent} cours récents selon la fenêtre existante de 4 jours. Dernière séance locale : ${marketStatus.latestDay??'inconnue'}.`
      :`Données locales : ${marketStatus.coverage.recent} instruments ont un cours dans la fenêtre existante de 4 jours; dernière séance locale : ${marketStatus.latestDay??'inconnue'}.`}
     {' '}Scheduler local : {marketStatus.scheduler.state==='ABSENT'?'absent':'actif'} · {marketStatus.activeJobCount} job(s) en cours.
     {marketStatus.staleRunningRecordCount>0&&` ${marketStatus.staleRunningRecordCount} ligne(s) « RUNNING » en base sont historiques et ne représentent pas un processus actif.`}
    </div>
    <p className="muted">Horaires nominaux : Europe {marketStatus.schedule.eur} · USA {marketStatus.schedule.usd} ({marketStatus.schedule.timezone}). {marketStatus.scheduler.state==='ABSENT'?'Aucune collecte locale n’est programmée actuellement; aucun prochain traitement n’est garanti.':'Le scheduler est déclaré actif.'} Ces compteurs décrivent l’historique local, pas la couverture MKD affichée au-dessus.</p>
    {marketStatus.jobs.length?<div className="table"><table><thead><tr><th>Traitement enregistré</th><th>Date de séance</th><th>État présenté</th><th>Actions mises à jour</th><th>Échecs</th></tr></thead><tbody>
     {marketStatus.jobs.slice(0,5).map((j,i)=><tr key={i}><td>{j.job_type}<small>{j.started_at}</small></td><td>{j.business_day}</td><td>{j.presentedStatus==='STALE_RECORD_NO_SCHEDULER'?'STATUT DB PÉRIMÉ — aucun job en cours':j.presentedStatus}</td><td>{j.succeeded_symbols}</td><td>{j.failed_symbols}</td></tr>)}
    </tbody></table></div>:<p className="muted">Aucun enregistrement de traitement dans l’historique local.</p>}
   </div>}
   {indexCoverage?.status==='OBSERVED'&&<div className="chart-panel">
    <h3>Couverture des univers étendus</h3>
    <p className="muted">Dernier vendredi terminé : {indexCoverage.priorFriday}. Le statut contrôle les historiques et les cours du vendredi, pas la légitimité de la composition officielle.</p>
    <div className="table"><table><thead><tr><th>Référentiel</th><th>Dernière composition</th><th>Titres</th><th>Historique ≥ 250 séances</th><th>Cours du vendredi</th><th>Couverture</th><th>Revue globale</th></tr></thead><tbody>
     {indexCoverage.indices.map(x=><tr key={x.index_code}>
      <td>{x.index_code==='STOXX600_ETF_PROXY'?'EXSA — positions ETF (proxy)':x.index_code}</td>
      <td>{x.snapshot_day}</td><td>{x.constituents}</td><td>{x.with_history}</td>
      <td>{x.with_friday_close}</td><td>{x.fridayCoveragePct} %</td>
      <td>{x.readyForWeekendReview?'Prête':'Incomplète'}</td>
     </tr>)}
    </tbody></table></div>
   </div>}
   <div className="chart-panel">
    <div className="chart-toolbar">
     <div><h3>Propositions d'achats fictifs — sélection quotidienne</h3>
      <small>Uniquement cassures de phase 2 confirmées pendant la dernière semaine terminée. Cours affichés = dernière clôture enregistrée, pas un prix en direct.</small></div>
     <button disabled={paperBusy||paperOrderBusy} onClick={()=>void loadPaperCandidates()}>{paperBusy?'Lecture en cours…':paperCandidates?.source==='MKD_PAPER'?'Actualiser le rapport PAPER':'Recalculer les candidats'}</button>
    </div>
    {paperError&&<div className="notice" role="alert">{paperError}</div>}
    {paperCandidates&&<>
     {paperCandidates.source==='MKD_PAPER'&&<div className="notice" role="status">
      <strong>Rapport du cycle automatique MKD · {paperCandidates.status} · {paperCandidates.businessDay??'aucun cycle'}</strong>
      <p>{paperCandidates.screened??0} instruments examinés · {paperCandidates.eligibleCount} candidats PAPER · {paperCandidates.orderCount??0} ordre(s) fictif(s) · données {paperCandidates.dataMode??'indisponibles'} · données certifiées: {paperCandidates.certified?'oui':'non'}.</p>
      {paperCandidates.warning&&<p><strong>{paperCandidates.warning}</strong></p>}
      {!paperCandidates.paperEnabled&&<p>Le cycle automatique est désactivé par sa configuration de sécurité.</p>}
      {!paperCandidates.reportComplete&&<p>Détails des candidats absents de ce cycle historique; le prochain cycle les enregistrera avec leurs motifs et décisions.</p>}
      {paperCandidates.blockReasons?.length? <p>Blocages du cycle: {paperCandidates.blockReasons.join(' · ')}</p>:null}
     </div>}
     <p className="muted">Signal recherché : semaine du {paperCandidates.signalWeekExpected} · Benchmark : {paperCandidates.benchmarkDay??'absent'} · Liquidités PAPER : {euro(paperCandidates.cash)} · Positions : {paperCandidates.positionsOpen}/4</p>
     <p><strong>{paperCandidates.eligibleCount===0?'Aucun signal d’achat confirmé':paperCandidates.eligibleCount+' configuration(s) confirmée(s)'}</strong></p>
     <div className="table"><table><thead><tr><th>Action</th><th>Signal</th><th>Dernière clôture</th><th>Stop théorique</th><th>Quantité</th><th>Risque estimé</th><th>Décision</th></tr></thead><tbody>
      {paperCandidates.candidates.filter(x=>x.eligible).map(x=><tr key={x.symbol}>
       <td><Link href={'/instrument/'+encodeURIComponent(x.symbol)}>{x.name} ({x.symbol})</Link></td>
       <td>{x.signalWeek}</td><td>{x.quoteDay} · {euro(x.quotePrice)}</td><td>{euro(x.stop)}</td>
       <td>{x.quantity}</td><td>{euro(x.maxPlannedLoss)}</td>
       <td>{paperCandidates.source==='MKD_PAPER'?<span>{x.executionReason==='PENDING_VERIFIED_NEXT_OPEN'?'Intention en attente':x.executionReason||x.executionStatus||'Évalué par le prochain cycle'}</span>:x.orderAllowed?<button disabled={paperBusy||paperOrderBusy} onClick={()=>void buyPaper(x)}>Acheter fictivement</button>:<span>Analyse week-end — ordre fermé</span>}</td>
      </tr>)}
      {paperCandidates.weekendResearchOnly&&<tr><td colSpan={7}>Revue du samedi/dimanche : aucun achat PAPER avant la prochaine séance.</td></tr>}
      {paperCandidates.eligibleCount===0&&<tr><td colSpan={7}>Aucun achat : attendre une cassure confirmée ou corriger les données absentes.</td></tr>}
     </tbody></table></div>
     <details style={{marginTop:14}}><summary>Pourquoi certaines valeurs sont écartées ?</summary>
      <div className="table"><table><thead><tr><th>Valeur</th><th>Motifs de refus</th></tr></thead><tbody>
       {paperCandidates.candidates.filter(x=>!x.eligible).map(x=><tr key={x.symbol}>
       <td>{x.symbol}</td><td>{x.executionReason??(x.reasons.join(' · ')||'—')}</td>
       </tr>)}
      </tbody></table></div>
     </details>
    </>}
    <p className="muted">{paperCandidates?.source==='MKD_PAPER'?'Cette page présente le résultat du cycle automatique en lecture seule; aucune action manuelle ne peut créer un ordre.':'Les achats fictifs manuels exigent une confirmation et utilisent le dernier cours enregistré. Aucun courtier n’est connecté.'} Les gaps peuvent entraîner une perte supérieure au stop théorique.</p>
   </div>
   <div className="cards">
    <article><small>Entrées phase 2 confirmées</small><h2>{scans.filter(s=>s.signal==='PHASE2_BREAKOUT'&&s.eligible).length}</h2></article>
    <article><small>Fins de phase 1 à surveiller</small><h2>{scans.filter(s=>s.signal==='PHASE1_LATE').length}</h2></article>
    <article><small>Formation d'une base</small><h2>{scans.filter(s=>s.signal==='PHASE1_BASE').length}</h2></article>
   </div>
   <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:14}}>
    <button className={screenView==='TOP'?'active':''} onClick={()=>setScreenView('TOP')}>Top 5 à surveiller ({topScans.length})</button>
    <button className={screenView==='PHASE2'?'active':''} onClick={()=>setScreenView('PHASE2')}>Phase 2 confirmée / avancée ({scans.filter(s=>['PHASE2_BREAKOUT','PHASE2_EXTENDED'].includes(s.signal)).length})</button>
    <button className={screenView==='PHASE1'?'active':''} onClick={()=>setScreenView('PHASE1')}>Bases de phase 1 ({scans.filter(s=>['PHASE1_LATE','PHASE1_BASE'].includes(s.signal)).length})</button>
    <button className={screenView==='OTHER'?'active':''} onClick={()=>setScreenView('OTHER')}>Autres configurations ({scans.length-missingScans.length-scans.filter(s=>['PHASE2_BREAKOUT','PHASE2_EXTENDED','PHASE1_LATE','PHASE1_BASE'].includes(s.signal)).length})</button>
    <button className={screenView==='MISSING'?'active':''} onClick={()=>setScreenView('MISSING')}>Données absentes / périmées ({missingScans.length})</button>
   </div>
   <div className="table"><table>
    <thead><tr><th>Valeur</th><th>Source / qualité</th><th>Couverture</th><th>Dernier cours</th><th>MM30</th><th>Écart résistance</th><th>Pente MM30</th><th>Volume ×</th><th>Force relative</th><th>Veille / cassure provisoire</th><th>Score veille</th><th>Signal hebdo</th><th>Motifs d’exclusion</th></tr></thead>
    <tbody>
     {visibleScans.length?visibleScans.map(s=><tr key={s.id}>
      <td><Link className="instrument-link" href={'/instrument/'+encodeURIComponent(s.symbol)}>{s.name} ↗</Link><small>{s.symbol} · {s.last?.day??'Non importé'}</small></td>
      <td>{s.source??'—'}<small>{s.qualityStatus??'qualité inconnue'} · {s.providerAvailable?s.provider:'fournisseur non exposé'}</small></td>
      <td>{s.coverage?.barCount??'—'} barres<small>{s.coverage?.firstDay??'—'} → {s.coverage?.lastDay??'—'}</small></td>
      <td>{euro(s.last?.close)}</td>
      <td>{euro(s.ma30)}</td>
      <td>{s.resistanceDistancePct==null?'—':s.resistanceDistancePct.toFixed(1)+' %'}</td>
      <td>{s.maSlope6Pct==null?'—':s.maSlope6Pct.toFixed(1)+' %'}</td>
      <td>{s.volumeRatio==null?'—':s.volumeRatio.toFixed(2)}</td>
      <td>{s.relativeStrength==null?'—':s.relativeStrength.toFixed(1)+' %'}</td>
      <td>{s.provisional?'CASSURE EN COURS — attente clôture hebdo':s.watchStatus==='NEAR_RESISTANCE'?'PROCHE RÉSISTANCE':s.watchStatus==='WATCH'?'SURVEILLANCE':'—'}
      <small>{s.distanceToResistancePct==null?'':(s.distanceToResistancePct>=0?'Écart : ':'Dépassement : ')+Math.abs(s.distanceToResistancePct).toFixed(1)+' %'}</small></td>
      <td>{s.watchScore==null?'—':s.watchScore+' / 100'}</td>
      <td>{s.signal==='PHASE2_BREAKOUT'&&s.eligible?'PHASE 2 CONFIRMÉE':
        s.signal==='PHASE2_EXTENDED'?'PHASE 2 TROP AVANCÉE':
        s.signal==='PHASE1_LATE'?'FIN DE PHASE 1':
        s.signal==='PHASE1_BASE'?'BASE EN FORMATION':s.signal}
        <small>Score indicatif : {s.setupScore??0}/100</small></td>
      <td style={{maxWidth:300}}>{s.reasons?.length?s.reasons.map((reason,i)=><small key={i}>• {reason}</small>):s.exclusionReason??'—'}</td>
     </tr>):<tr><td colSpan={13}>Aucun titre dans cette catégorie avec les données disponibles.</td></tr>}
    </tbody></table></div>
   <p className="muted">Classement indicatif sur semaines clôturées et benchmark de même devise. Le score de veille classe les configurations proches, sans représenter une probabilité ni autoriser un achat. Une cassure quotidienne en cours de semaine reste provisoire ; seule la clôture hebdomadaire peut confirmer la phase 2.</p>
   </section>:tab===2?<section>
    <h2>V4 · Backtesting portefeuille multi-actions</h2>
    {lot.startsWith('actuel-')?<p className="notice">Simulation historique · EXSA.DE {portfolioBusy||portfolioBacktestError?'':latest}. {researchSource==='MKD_FT'?'MKD · staged_unverified. Financial Times le 24 octobre 2025.':researchSource==='MKD'?'MKD · staged_unverified.':researchSource==='LOCAL'?'Historique local.':''} Composition rétrospective, opérations sur titres incomplètes. Hors PAPER.</p>:<p className="notice">Archive au 13 novembre 2026 · EXSA.DE. Le calcul courant exige un indice à jour. Séance du 24 octobre 2025 complétée avec le Financial Times. Univers reconstitué après les faits, opérations sur titres incomplètes. Résultats séparés du PAPER.</p>}
    <div className="chart-toolbar"><strong>Quantité simulée</strong><div>{['actuel-fraction','actuel-entier','fraction','entier'].map(m=><button key={m} disabled={portfolioBusy} className={lot===m?'active':''} onClick={()=>{setLot(m);void loadPortfolioBacktest(portfolioHorizon,m)}}>{m==='fraction'?'Fractions · archive':m==='entier'?'Titres entiers · archive':m==='actuel-fraction'?'Fractions · courant':'Titres entiers · courant'}</button>)}</div></div>
    <p className="muted">Portefeuille fictif unique de 500 €, capital partagé entre les valeurs en euros. Signaux Weinstein hebdomadaires, entrée la semaine suivante, quatre positions maximum, frais et stops simulés. Aucune écriture en base et aucun ordre réel.</p>
    <div className="chart-toolbar">
     <strong>Durée maximale de détention</strong>
     <div>{[4,8,12,26].map(weeks=><button disabled={portfolioBusy} key={weeks} className={portfolioHorizon===weeks?'active':''} onClick={()=>{setPortfolioHorizon(weeks);void loadPortfolioBacktest(weeks)}}>{weeks} sem.</button>)}</div>
    </div>
    {portfolioBusy?<p>Calcul en cours...</p>:portfolioBacktestError?<div className="notice" role="alert">{portfolioBacktestError}</div>:portfolioBacktest&&<>
      <div className="cards">
       <article><small>Équité finale simulée</small><h2>{euro(portfolioBacktest.finalEquity)}</h2></article>
       <article><small>Performance fictive</small><h2>{portfolioBacktest.returnPct.toFixed(2)} %</h2></article>
       <article><small>Recul maximal simulé</small><h2>{portfolioBacktest.maxDrawdownPct.toFixed(2)} %</h2></article>
       <article><small>Positions clôturées</small><h2>{portfolioBacktest.tradeCount}</h2></article>
       <article><small>Taux de transactions gagnantes</small><h2>{portfolioBacktest.winRatePct==null?'—':portfolioBacktest.winRatePct.toFixed(1)+' %'}</h2></article>
       <article><small>Actions analysées</small><h2>{portfolioBacktest.symbolsAnalyzed}</h2></article>
      </div>
      {portfolioBacktest.windows&&<>
       <h3>Résultats sur les dernières semaines complètes</h3>
       <p>Les fenêtres suivent le même portefeuille sans remise à zéro. Les semaines de préparation précèdent la première entrée possible et restent en liquidités. EXSA.DE est comparé en prix. Le brut conserve les mêmes quantités et réintègre les frais et le glissement de la période. L’écart est exprimé en points de rendement. Les simulations EUR ne comportent aucune conversion de devise.</p>
       <div className="table"><table><thead><tr>{['Semaines','Brut %','Net %','Coûts (pts)','EXSA %','Annualisé %','Recul %','Sharpe','Sortino','Facteur de profit','Exécutions','Gagnants %','Détention (sem.)','Exposition %','Rotation %','Frais','Glissement'].map(h=><th key={h}>{h}</th>)}</tr></thead>
       <tbody>{portfolioBacktest.windows.map(w=><tr key={w.weeks}><td>{w.weeks}{w.warmupWeeks>0&&<small>dont {w.warmupWeeks} de préparation</small>}</td>
       {w.available?<>{[w.grossReturnPct,w.returnPct,w.costDragPct,w.benchmarkPct,w.annualizedPct,w.maxDrawdownPct,w.sharpe,w.sortino,w.profitFactor,w.executions,w.winRatePct,w.averageHoldingWeeks,w.exposurePct,w.turnoverPct].map((v,i)=><td key={i}>{displayMetric(v)}</td>)}<td>{euro(w.fees)}</td><td>{euro(w.slippage)}</td></>:<td colSpan={16}>Historique incomplet</td>}</tr>)}</tbody></table></div>
       <small>Sharpe et Sortino annualisés à taux nul. Exposition moyenne en fin de semaine. Rotation cumulée des achats et ventes sur encours moyen. Les tirets signalent une mesure indisponible ou non définie.</small>
      </>}
      <h3>Comparaison de trois périodes chronologiques</h3>
      <p className="muted">Découpage fixe 60 % / 20 % / 20 % du calendrier, sans réglage des paramètres : indicateurs descriptifs, pas validation statistique hors échantillon.</p>
      <div className="table"><table><thead><tr><th>Période</th><th>Du</th><th>Au</th><th>Semaines</th><th>Performance</th><th>Sorties</th></tr></thead>
      <tbody>{portfolioBacktest.periods.map(p=><tr key={p.name}>
       <td>{p.name==='EARLY_60'?'Premiers 60 %':p.name==='MIDDLE_20'?'20 % intermédiaires':'Derniers 20 %'}</td><td>{p.from??'—'}</td><td>{p.to??'—'}</td><td>{p.weeks}</td><td>{p.returnPct==null?'—':p.returnPct.toFixed(2)+' %'}</td><td>{p.trades}</td>
      </tr>)}</tbody></table></div>
      <h3>Évolution chronologique de l'équité fictive</h3>
      <div className="table"><table><thead><tr><th>Semaine</th><th>Liquidités</th><th>Équité estimée</th><th>Positions ouvertes</th></tr></thead><tbody>
       {portfolioBacktest.equityCurve.slice(-20).reverse().map(x=><tr key={x.week}><td>{x.week}</td><td>{euro(x.cash)}</td><td>{euro(x.equity)}</td><td>{x.openPositions}</td></tr>)}
      </tbody></table></div>
      <h3>Transactions fictives terminées</h3>
      <div className="table"><table><thead><tr><th>Action</th><th>Signal</th><th>Entrée</th><th>Sortie</th><th>Quantité</th><th>Résultat</th><th>Motif</th></tr></thead><tbody>
       {portfolioBacktest.trades.length?portfolioBacktest.trades.slice(-30).reverse().map((x,i)=><tr key={x.symbol+'-'+x.entryWeek+'-'+i}><td><Link href={'/instrument/'+encodeURIComponent(x.symbol)}>{x.symbol}</Link></td><td>{x.signalWeek}</td><td>{x.entryWeek}</td><td>{x.exitWeek}</td><td>{x.quantity}</td><td>{euro(x.pnl)}</td><td>{x.exitReason}</td></tr>):
        <tr><td colSpan={7}>Aucune transaction admissible avec ce capital et ces règles.</td></tr>}
      </tbody></table></div>
      <p className="muted">Signaux ignorés : {portfolioBacktest.skipped.length}. Positions théoriques encore ouvertes : {portfolioBacktest.positionsOpen.join(', ')||'aucune'}.</p>
      <p className="muted">Limites : univers actuel soumis au biais de survivance, cours Yahoo non corrigés indépendamment des splits/dividendes, hypothèses simplifiées de prix d'exécution et d'ordre intrase semaine, aucun impôt ni change historique. Simulation non prédictive.</p>
    </>}
  </section>:
  <section><h2>Portefeuille</h2>
  <div className="table"><table><thead><tr><th>Valeur</th><th>Quantité</th><th>PRU</th><th>Cours</th><th>Valeur comptabilisée</th><th>Stop actuel</th><th>Signal</th><th>Action</th></tr></thead><tbody>{data?.positions.length?data.positions.map(p=><tr key={p.id}><td>{p.name}<small>{p.symbol}</small></td><td>{Number(p.qty).toLocaleString('fr-FR',{minimumFractionDigits:6,maximumFractionDigits:6})}</td><td>{exactEuro(p.avg)}</td><td>{markPrice(p)}<small>{p.quoteDate}</small>{p.closePrecision==='LEGACY_6DP'&&<small>Cours historique arrondi à six décimales</small>}</td><td>{exactEuro(p.marketValue)}</td><td>{exactEuro(p.stop)}</td><td>{p.alert}</td><td>{data.mkdPaperCycle?.paperEnabled?'Gestion automatique':<button disabled={p.last==null} onClick={()=>void order(p,'SELL')}>Vendre paper</button>}</td></tr>):<tr><td colSpan={8}>Aucune position ouverte</td></tr>}</tbody></table></div>
  {data?.positions.some(p=>p.closePrecision==='LEGACY_6DP')&&<p className="notice">Le cours historique a été arrondi après le calcul de la valeur. La multiplication du cours affiché par la quantité peut donc différer du montant comptabilisé.</p>}
  <h2>Historique paper</h2><div className="table"><table><thead><tr><th>Comptabilisation · Paris</th><th>Instrument</th><th>Opération</th><th>Quantité</th><th>Prix</th><th>Frais</th><th>Stop</th><th>Risque initial</th></tr></thead><tbody>{data?.orders.map(o=><tr key={o.id}><td>{parisTime(o.created_at)}</td><td>{o.symbol}</td><td>{o.side}</td><td>{Number(o.qty).toLocaleString('fr-FR',{minimumFractionDigits:6,maximumFractionDigits:6})}</td><td>{exactEuro(Number(o.price))}</td><td>{euro(Number(o.fee))}</td><td>{exactEuro(o.stop==null?null:Number(o.stop))}</td><td>{exactEuro(data.mkdPaperCycle?.events.find(e=>e.order_id===String(o.id))?.planned_loss_eur)}</td></tr>)}</tbody></table></div></section>}
 </main>;
}
