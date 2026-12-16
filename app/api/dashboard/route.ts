import {reconcilePaperDisplay} from '../../../src/mkd-portfolio-display.mjs';
import {pool} from '../../../lib/db';
export const dynamic='force-dynamic';
export async function GET(){
 const db=await pool.connect().catch(()=>null);
 if(!db)return Response.json({error:'Database unavailable'},{status:503});
 try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const initial=Number((await db.query("SELECT value FROM settings WHERE key='initial_cash'")).rows[0]?.value ?? 500);
  const orders=(await db.query("SELECT o.*,i.symbol,i.name FROM orders o JOIN instruments i ON i.id=o.instrument_id ORDER BY o.id")).rows;
  // Index-backed last bar per instrument. The previous DISTINCT ON scanned
  // and sorted every daily candle (over 1M bars on the real WSL universe).
  // No schema change: candles already has PRIMARY KEY(instrument_id,day).
  const candles=(await db.query(`SELECT i.id AS instrument_id,
     c.day::text AS day,c.close::float8 AS close
    FROM instruments i
    JOIN LATERAL (
      SELECT day,close FROM candles
      WHERE instrument_id=i.id ORDER BY day DESC LIMIT 1
    ) c ON TRUE`)).rows;
  const last=new Map<number,{day:string,close:number}>(candles.map(c=>[Number(c.instrument_id),{day:c.day,close:Number(c.close)}]));
  const stops=(await db.query("SELECT * FROM risk_stops")).rows;
  const stopMap=new Map<number,number>(stops.map(s=>[Number(s.instrument_id),Number(s.current_stop)]));
  let cash=initial;
  const holdings=new Map<number,{id:number,symbol:string,name:string,qty:number,cost:number}>();
  for(const o of orders){
   const id=Number(o.instrument_id),q=Number(o.qty),price=Number(o.price),fee=Number(o.fee);
   const h=holdings.get(id)||{id,symbol:o.symbol,name:o.name,qty:0,cost:0};
   if(o.side==='BUY'){h.qty+=q;h.cost+=q*price+fee;cash-=q*price+fee}
   else{const avg=h.qty?h.cost/h.qty:0;h.qty-=q;h.cost-=q*avg;cash+=q*price-fee}
   holdings.set(id,h);
  }
  const positions=[...holdings.values()].filter(h=>h.qty>0).map(h=>{
   const quote=last.get(h.id);const stop=stopMap.get(h.id)??null;
   return {...h,avg:h.cost/h.qty,last:quote?.close??null,quoteDate:quote?.day??null,stop,
    alert:quote&&stop!==null&&quote.close<=stop?'SELL_REVIEW':'HOLD'};
  });
  const instruments=(await db.query("SELECT id,symbol,name,currency FROM instruments WHERE currency IN ('EUR','USD') ORDER BY symbol")).rows;
  const signals=instruments.map(i=>({id:Number(i.id),symbol:i.symbol,name:i.name,currency:i.currency,
   last:last.get(Number(i.id))??null,status:'NO_CONFIRMED_SIGNAL'}));
  const equity=cash+positions.reduce((n,h)=>n+(h.last??h.avg)*h.qty,0);
  let mkdPaperCycle=null;
  const paperTables=(await db.query(`SELECT to_regclass('mkd_paper_cycle_runs') AS runs,
    to_regclass('mkd_paper_valuation_runs') AS valuations,
    to_regclass('mkd_paper_position_marks') AS marks,
    to_regclass('mkd_paper_trade_events') AS events`)).rows[0];
  if(paperTables?.runs&&paperTables?.valuations&&paperTables?.marks&&paperTables?.events){
   const latest=(await db.query(`SELECT r.business_day::text AS business_day,r.status,r.order_count,
     r.details,v.cash_eur::float8 AS cash_eur,v.market_value_eur::float8 AS market_value_eur,
     v.equity_eur::float8 AS equity_eur,v.data_mode,v.quality_status,v.certified,v.providers
     FROM mkd_paper_cycle_runs r LEFT JOIN mkd_paper_valuation_runs v USING(business_day)
     ORDER BY r.business_day DESC LIMIT 1`)).rows[0]??null;
   if(latest){
    const marks=(await db.query(`SELECT instrument_id::float8 AS instrument_id,symbol,quantity::float8 AS quantity,
      COALESCE(source_close,close)::float8 AS close,close::float8 AS stored_close,
      source_close::text AS source_close,
      CASE WHEN source_close IS NULL THEN 'LEGACY_6DP' ELSE 'SOURCE_DECIMAL' END AS close_precision,
      round(quantity*source_close,6)=market_value_eur AND round(source_close,6)=close AS product_verified,
      market_value_eur::float8 AS market_value_eur,session_day::text AS session_day,quality_status,
      provider,revision,published_at,first_available_at,observed_at
      FROM mkd_paper_position_marks WHERE business_day=$1 ORDER BY symbol`,[latest.business_day])).rows;
    const events=(await db.query(`SELECT e.order_id::text AS order_id,e.side,i.symbol,e.signal_day::text AS signal_day,
      e.fill_day::text AS fill_day,e.mic,e.source,e.quality_status,e.data_mode,e.certified,e.provider,
      e.revision,e.published_at,e.first_available_at,e.observed_at,e.warning,e.created_at,
      o.qty::float8 AS quantity,o.price::float8 AS price,o.stop::float8 AS stop,o.fee::float8 AS fee,
      execution->>'committedAt' AS decision_at,execution->>'openAt' AS price_at,
      e.observed_at AS received_at,o.created_at AS booked_at,execution->>'asOf' AS validation_as_of,
      (execution->>'reference')::float8 AS reference_price,true AS experimental,
      execution->'terms'->>'policy' AS opening_policy,(execution->'terms'->>'priceLimit')::float8 AS price_limit,
      execution->>'reason' AS exit_reason,(execution->>'netPnl')::float8 AS realized_net_pnl,
      (execution->>'plannedLoss')::float8 AS planned_loss_eur,
      (execution->>'slippage')::float8 AS slippage_eur
      FROM mkd_paper_trade_events e JOIN instruments i ON i.id=e.instrument_id
      JOIN orders o ON o.id=e.order_id AND o.instrument_id=e.instrument_id AND o.side=e.side
      LEFT JOIN LATERAL (
        SELECT entry AS execution FROM mkd_paper_cycle_runs r
        CROSS JOIN LATERAL jsonb_array_elements(CASE e.side WHEN 'BUY' THEN r.details->'buys'
         ELSE r.details->'exits' END) AS entry
        WHERE r.business_day=(e.created_at AT TIME ZONE 'Europe/Paris')::date
         AND entry->>'orderId'=e.order_id::text AND entry->>'symbol'=i.symbol
      ) audit ON true
      ORDER BY e.created_at DESC,e.order_id DESC LIMIT 30`)).rows;
    mkdPaperCycle={...latest,executionAuthorized:false,brokerCalls:0,marks,events,
     paperOnly:true,paperEnabled:process.env.WEINSTEIN_MKD_PAPER_ENABLED==='true'&&
      process.env.WEINSTEIN_PAPER_ONLY_MODE==='true'&&process.env.BROKER_ENABLED!=='true'&&
      process.env.LIVE_EXECUTION_AUTHORIZED!=='true'};
   }
  }
  const valuation=process.env.WEINSTEIN_MKD_PAPER_ENABLED==='true'
   ?reconcilePaperDisplay({positions,cash,cycle:mkdPaperCycle})
   :{positions,cash,equity,valuationStatus:'LOCAL'};
  await db.query('COMMIT');
  return Response.json({mode:'PAPER',initial,...valuation,signals,orders:orders.slice(-30).reverse(),mkdPaperCycle});
 }catch{
  await db.query('ROLLBACK').catch(()=>{});
  return Response.json({error:'Database unavailable'},{status:503});
 }finally{db.release()}
}
