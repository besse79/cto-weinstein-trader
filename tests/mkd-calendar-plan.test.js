import test from 'node:test';
import assert from 'node:assert/strict';
import {paperCalendarPlan} from '../src/mkd-calendar-plan.mjs';

const day='2026-12-14';
const instruments=['ENG.MC','IBE.MC'].map(symbol=>({symbol,currency:'EUR'}));
const days=['2026-11-02','2026-12-11',day];
const sessions=days.map(date=>({date,opensAt:date+'T08:00:00Z'}));

test('one validated calendar per MIC with separate prior-day data and opening intent',async()=>{
 const calls=[],wait=[];
 const plan=await paperCalendarPlan({day,instruments,pause:async ms=>wait.push(ms),
  load:async({mic,endExclusive})=>{
   assert.equal(endExclusive,'2026-12-15');
   calls.push(mic);
   if(calls.length<=2)throw Error('MKD_NETWORK_UNAVAILABLE timeout');
   return {days,sessions};
  }});
 assert.deepEqual(calls,['ARCX','ARCX','ARCX','XETR','XMAD']);
 assert.deepEqual(wait,[1200,2400]);
 assert.deepEqual(plan.expectedSessionsByMic.XMAD,days.slice(0,-1));
 assert.deepEqual(plan.short.XMAD,['2026-12-11']);
 assert.deepEqual(plan.firstOpenByMic.XMAD,{day,openAt:day+'T08:00:00Z',signalDay:'2026-12-11'});
});
test('calendar errors stop before scanning, retries limited to transport',async()=>{
 for(const [msg,count] of [['MKD_NETWORK_UNAVAILABLE timeout',3],['invalid version',1]]){
  let n=0;
  await assert.rejects(paperCalendarPlan({day,instruments,pause:async()=>{},
   load:async()=>{n++;throw Error(msg)}}),new RegExp(msg));
  assert.equal(n,count);
 }
});
