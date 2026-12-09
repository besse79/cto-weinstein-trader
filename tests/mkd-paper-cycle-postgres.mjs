import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {executeMkdPaperCycle} from '../src/mkd-paper-cycle.mjs';

const connectionString=process.env.WEINSTEIN_TEST_DATABASE_URL;
if(!connectionString||!(process.env.CI==='true'||process.env.WEINSTEIN_ALLOW_ISOLATED_PG_TEST==='1'))
 throw Error('Set WEINSTEIN_TEST_DATABASE_URL and CI=true (or WEINSTEIN_ALLOW_ISOLATED_PG_TEST=1) for isolated PostgreSQL test');
const schema='wz_paper_test_'+process.pid;
const admin=new pg.Client({connectionString});
await admin.connect();
await admin.query(`CREATE SCHEMA ${schema}`);
const pool=new pg.Pool({connectionString,max:4});
async function scopedClient(){
 const client=await pool.connect();
 await client.query(`SET search_path TO ${schema}`);
 return client;
}
const dayStamp=day=>`${day}T20:00:00.000Z`;
function bar(day,{open=100,high=101,low=99,close=100}={}){
 return {day,open,high,low,close,volume:100000,source:'MKD',qualityStatus:'valid',
  provider:'yahoo',revision:1,publishedAt:dayStamp(day),firstAvailableAt:dayStamp(day),
  observedAt:dayStamp(day),provenanceComplete:true,paperEligible:true};
}
function scan({asOf='2026-11-16T23:00:00.000Z',bars=[bar('2026-11-16')],paperEligible=true,
 dataMode='MKD_CERTIFIED'}={}){
 const staged=dataMode==='MKD_STAGED_PAPER';
 const normalized=bars.map(x=>staged?{...x,qualityStatus:'staged_unverified',provider:null,revision:null,
  publishedAt:null,firstAvailableAt:null,paperEligible:false,provenanceComplete:false}:x);
 return {source:'MKD_VERSIONED_READ_ONLY',mode:'PAPER_CANDIDATES',dataMode,certified:!staged,
  asOf,paperEligible,executionAuthorized:false,paperWarning:staged?'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY':null,
  paperBlockReasons:paperEligible?[]:['PAPER_PROVENANCE_INCOMPLETE'],counts:{total:1},
  benchmarks:{EUR:{symbol:'EXSA.DE',mic:'XETR',instrumentId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
   identityValid:!staged,sessionCoverageComplete:true,dataFresh:true,provenanceComplete:!staged,
   provider:staged?null:'yahoo',qualityStatus:staged?'staged_unverified':'valid',
   latest:bars.at(-1)?.day,expectedLatestSession:bars.at(-1)?.day}},
  results:[{id:'FIX.PA',symbol:'FIX.PA',name:'Frozen test fixture',currency:'EUR',source:'MKD',
   instrumentId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',mic:'XPAR',identityValid:!staged,
   instrumentIdentity:staged?null:{instrument_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    provider:'yahoo',symbol:'FIX.PA',mic:'XPAR',currency:'EUR',valid_from:'2020-01-01T00:00:00Z',valid_to:null},
   expectedLatestSession:bars.at(-1)?.day,
   provider:staged?null:'yahoo',qualityStatus:staged?'staged_unverified':'valid',dataQualified:!staged,
   dataFresh:true,sessionCoverageComplete:true,paperDataTraceable:!staged,paperEligible:!staged,
   eligible:!staged,signal:'PHASE2_BREAKOUT',asOf:'2026-11-13',last:{day:bars.at(-1)?.day,close:bars.at(-1)?.close},
   supportCandidate:96,relativeStrength:6,volumeRatio:2,bars:normalized,
   paperWarning:staged?'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY':null}]
 };
}
let client=null,noFillClient=null;
try{
 client=await scopedClient();
 await client.query(await readFile(new URL('../sql/init.sql',import.meta.url),'utf8'));
 await client.query(await readFile(new URL('../sql/migrations/006_mkd_paper_cycles.sql',import.meta.url),'utf8'));
 const created=await client.query(`INSERT INTO instruments(symbol,name,currency)
  VALUES('FIX.PA','Frozen test fixture','EUR') RETURNING id`);
 const instrumentId=created.rows[0].id;
 const flags={enabled:true,paperOnly:true,brokerEnabled:false,expectedCount:1};

 // A staged observation with the currently unavailable provider/revision/
 // publication fields is recorded as blocked and creates no ledger entry.
 const blocked=await executeMkdPaperCycle(client,{businessDay:'2026-11-16',
  scan:scan({dataMode:'MKD_STAGED_PAPER',paperEligible:false,
   bars:[{...bar('2026-11-16'),qualityStatus:'staged_unverified',provider:null,revision:null,
    publishedAt:null,firstAvailableAt:null,paperEligible:false}]}),...flags});
 assert.equal(blocked.status,'BLOCKED');
 assert.equal(Number((await client.query('SELECT COUNT(*) FROM orders')).rows[0].count),0);
 assert.equal(Number((await client.query("SELECT value FROM settings WHERE key='initial_cash'")).rows[0].value),500);
 await client.query("DELETE FROM mkd_paper_cycle_runs WHERE business_day='2026-11-16'");

 // Frozen, qualified weekly signal -> first post-signal session open BUY + EOD mark.
 const monday=await executeMkdPaperCycle(client,{businessDay:'2026-11-16',
  scan:scan({bars:[bar('2026-11-16',{open:100,high:101,low:99,close:100})]}),...flags});
 assert.equal(monday.status,'SUCCESS');assert.equal(monday.orderCount,1);
 assert.equal(monday.buys[0].fillDay,'2026-11-16');assert.equal(monday.buys[0].signalDay,'2026-11-13');
 assert.equal(monday.positions,1);assert.equal(monday.cash,399.5);assert.equal(monday.equity,499.5);
 assert.ok(monday.cash<=500);
 const afterBuy=await client.query(`SELECT side,qty::float8 AS qty,price::float8 AS price,fee::float8 AS fee,mode
  FROM orders WHERE instrument_id=$1 ORDER BY id`,[instrumentId]);
 assert.equal(afterBuy.rows.length,1);assert.equal(afterBuy.rows[0].side,'BUY');assert.equal(afterBuy.rows[0].mode,'PAPER');
 assert.equal(Number((await client.query('SELECT COUNT(*) FROM mkd_paper_position_marks')).rows[0].count),1);

 // Retry is idempotent; next completed daily candle touches the stop and sells.
 const duplicate=await executeMkdPaperCycle(client,{businessDay:'2026-11-16',
  scan:scan({bars:[bar('2026-11-16',{open:100,high:101,low:99,close:100})]}),...flags});
 assert.equal(duplicate.status,'SKIPPED_ALREADY_COMPLETE');
 const tuesday=await executeMkdPaperCycle(client,{businessDay:'2026-11-17',
  scan:scan({asOf:'2026-11-17T23:00:00.000Z',bars:[
   bar('2026-11-16',{open:100,high:101,low:99,close:100}),
   bar('2026-11-17',{open:97,high:98,low:95,close:96})
  ]}),...flags});
 assert.equal(tuesday.status,'SUCCESS');assert.equal(tuesday.orderCount,1);
 assert.equal(tuesday.exits[0].reason,'STOP_TOUCHED');assert.equal(tuesday.positions,0);
 assert.ok(tuesday.cash>=0&&tuesday.cash<=500);
 const orders=await client.query(`SELECT side,qty::float8 AS qty,price::float8 AS price,fee::float8 AS fee,mode
  FROM orders WHERE instrument_id=$1 ORDER BY id`,[instrumentId]);
 assert.deepEqual(orders.rows.map(x=>x.side),['BUY','SELL']);
 assert.ok(orders.rows.every(x=>x.mode==='PAPER'));
 const cashes=(await client.query('SELECT cash_eur::float8 AS cash FROM mkd_paper_valuation_runs ORDER BY business_day')).rows;
 assert.deepEqual(cashes.map(x=>x.cash),[399.5,tuesday.cash]);
 assert.ok(cashes.every(x=>x.cash>=0&&x.cash<=500));
 assert.equal(Number((await client.query('SELECT COUNT(*) FROM orders')).rows[0].count),2);
 client.release(); client=null;

 // Missing the first post-signal open is a no-fill; the historical Monday open
 // cannot be silently applied to a Tuesday cycle.
 noFillClient=await scopedClient();
 const noFill=await executeMkdPaperCycle(noFillClient,{businessDay:'2026-11-18',
  scan:scan({asOf:'2026-11-18T23:00:00.000Z',bars:[bar('2026-11-16'),bar('2026-11-17'),bar('2026-11-18')]}),...flags});
 assert.equal(noFill.status,'SUCCESS');assert.equal(noFill.orderCount,0);
 assert.equal(noFill.cash,tuesday.cash);assert.equal(noFill.positions,0);
 assert.equal(Number((await noFillClient.query('SELECT COUNT(*) FROM orders')).rows[0].count),2);
 noFillClient.release(); noFillClient=null;
 console.log('PASS isolated PostgreSQL MKD PAPER buy→mark→sell; staged blocked; idempotent; cash ≤ 500 EUR; missed open not backfilled');
}finally{
 client?.release(); noFillClient?.release();
 await pool.end();
 await admin.query(`DROP SCHEMA ${schema} CASCADE`).catch(()=>{});
 await admin.end();
}
