import test from 'node:test';
import assert from 'node:assert/strict';
import {sizeOpening,checkCommitment,intentHistory} from '../src/paper-opening.mjs';
import {evaluatePaperBar} from '../src/paper-execution.mjs';
const request={cash:500,reference:19.04000092,stop:16.70999908,fee:.5,fractional:true};
test('six-decimal entry and exit, 10 bp each way, both fees and a binding EUR 5 cap',()=>{
 const s=sizeOpening(request);
 assert.equal(s.price,19.059041);
 assert.equal(s.stopFill,16.693289);
 assert.ok(s.quantity<1.704512);
 assert.ok(s.maxPlannedLoss<=5);
 assert.ok((s.quantity+.000001)*(s.price-s.stopFill)+1>5);
 assert.ok(1.716736*(s.price-s.stopFill)+1>5);
 assert.equal(sizeOpening({...request,fractional:false}).quantity,1);
 for(const reference of [NaN,0,-1,16.709999,Infinity])
  assert.equal(sizeOpening({...request,reference}).eligible,false);
 const gap=evaluatePaperBar({entry:s.price,initialStop:s.initialStop,currentStop:s.initialStop,
   peakPrice:s.price,bar:{open:14,low:12,high:16,close:15}});
 assert.equal(gap.reason,'GAP_THROUGH_STOP');
 assert.ok((s.price-gap.fill)*s.quantity+1>5);
});
const session={day:'2026-12-14',signalDay:'2026-12-11',openAt:'2026-12-14T08:00:00Z'};
const intent={symbol:'FIX',mic:'XMAD',iid:'id',session:session.day,signalDay:session.signalDay,
 openAt:session.openAt,stop:16,asOf:'2026-12-14T07:10:00Z'};
const bar={day:session.day,publishedAt:'2026-12-14T20:00:00Z',firstAvailableAt:'2026-12-15T03:00:00Z',
 observedAt:'2026-12-15T03:10:00Z'};
const args={intent,session,bar,row:{symbol:'FIX',mic:'XMAD',instrumentId:'id',expectedLatestSession:bar.day},
 signalDay:intent.signalDay,stop:16,committedAt:new Date('2026-12-14T07:50:00Z'),
 asOf:'2026-12-15T06:00:00Z',businessDay:'2026-12-15'};
test('EOD settlement requires a unique prospective identity and strict publication timeline',()=>{
 assert.equal(checkCommitment(args),null);
 for(const patch of [{intent:null},{session:null},{committedAt:session.openAt},{stop:15},
  {businessDay:'2026-12-16'},{bar:{...bar,observedAt:'2026-12-15T08:00:00Z'}},
  {intent:{...intent,iid:'another'}},{bar:{...bar,publishedAt:'2026-12-14T07:00:00Z'}}])
  assert.ok(checkCommitment({...args,...patch}));
});
test('pending, expired, cancelled, invalidated and executed remain distinct',()=>{
 const data={pending:[],previous:new Map([['FIX',intent]]),buys:[],noFillReasons:[],candidates:[]};
 for(const [reason,status] of [['PENDING_SIZE_CHANGED','CANCELLED'],['PENDING_EXPIRED','EXPIRED'],
  ['PENDING_TIMELINE_INVALID','INVALIDATED']])
  assert.equal(intentHistory({...data,noFillReasons:[{symbol:'FIX',reason}]})[0].status,status);
 assert.equal(intentHistory({...data,buys:[{symbol:'FIX',orderId:10}]})[0].status,'EXECUTED');
 assert.equal(intentHistory({...data,previous:new Map(),pending:[intent]})[0].status,'PENDING');
});

test('prospective quantity, fees and slipped ceiling are frozen before the target bar',async()=>{
 const {openingTerms,acceptsOpening}=await import('../src/paper-opening.mjs');
 for(const fractional of [true,false]){
  const terms=openingTerms({...request,fractional});
  const intent={terms,stop:terms.stop,quantity:terms.quantity,reference:terms.reference};
  assert.ok(acceptsOpening(intent,terms.priceLimit,.5,fractional));
  assert.ok(!acceptsOpening(intent,terms.priceLimit+.000001,.5,fractional));
  assert.ok(!acceptsOpening({...intent,terms:null},terms.priceLimit,.5,fractional));
  assert.ok(!acceptsOpening({...intent,terms:{...terms,priceLimit:999}},terms.priceLimit,.5,fractional));
  assert.ok(!acceptsOpening(intent,terms.priceLimit,.6,fractional));
 }
});
