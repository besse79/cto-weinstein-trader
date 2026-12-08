import test from 'node:test';
import assert from 'node:assert/strict';
import {presentLocalCollectionStatus} from '../src/local-collection-presentation.mjs';

const coverage={instruments:1107,with_history:836,needing_history:271,recent:0,latest_day:'2026-12-04'};
const jobs=[{job_type:'BOOTSTRAP',status:'RUNNING',business_day:'2026-12-04',finished_at:null}];

test('a stale database RUNNING record is not presented as a live job when scheduler is absent',()=>{
 const status=presentLocalCollectionStatus({coverage,jobs,schedulerActive:false});
 assert.equal(status.source,'W_LOCAL_POSTGRESQL_HISTORY');
 assert.equal(status.dataState,'STALE_OR_NO_RECENT_DATA');
 assert.equal(status.latestDay,'2026-12-04');
 assert.equal(status.scheduler.state,'ABSENT');
 assert.match(status.schedulerMessage,/Scheduler local absent/);
 assert.equal(status.activeJobCount,0);
 assert.equal(status.staleRunningRecordCount,1);
 assert.equal(status.jobs[0].status,'RUNNING');
 assert.equal(status.jobs[0].presentedStatus,'STALE_RECORD_NO_SCHEDULER');
 assert.equal(jobs[0].presentedStatus,undefined);
});

test('recent-data label uses only the existing database coverage count',()=>{
 const status=presentLocalCollectionStatus({coverage:{...coverage,recent:7},jobs:[],schedulerActive:false});
 assert.equal(status.dataState,'RECENT_BY_EXISTING_4_DAY_RULE');
 assert.equal(status.scheduler.state,'ABSENT');
 assert.equal(status.activeJobCount,0);
});

test('an explicitly provisioned scheduler keeps RUNNING status distinct from stale records',()=>{
 const status=presentLocalCollectionStatus({coverage,jobs,schedulerActive:true});
 assert.equal(status.scheduler.state,'ACTIVE');
 assert.match(status.schedulerMessage,/déclaré actif/);
 assert.equal(status.activeJobCount,1);
 assert.equal(status.staleRunningRecordCount,0);
 assert.equal(status.jobs[0].presentedStatus,'RUNNING');
});
