import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMkdPaperDisplay} from '../src/mkd-paper-display.mjs';

const flags={enabled:true,paperOnly:true,brokerEnabled:false,liveExecutionAuthorized:false};

test('MKD cycle report is read-only, preserves staged warning and displays automatic candidate decisions',()=>{
 const candidate={symbol:'FIX.PA',signal:'PHASE2_BREAKOUT',eligible:true,orderAllowed:true,
  executionStatus:'NOT_EXECUTED',executionReason:'MISSED_FIRST_POST_SIGNAL_SESSION_NO_BACKFILL',reasons:[]};
 const report=buildMkdPaperDisplay({business_day:'2026-12-11',status:'SUCCESS',order_count:0,
  cash_eur:500,equity_eur:500,details:{dataMode:'MKD_STAGED_PAPER',certified:false,
   warning:'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY',screened:302,eligible:1,
   paperCandidates:[candidate],noFillReasons:[{symbol:'FIX.PA',reason:candidate.executionReason}]}},flags);
 assert.equal(report.source,'MKD_PAPER');assert.equal(report.mode,'PAPER_AUTOMATIC');
 assert.equal(report.automatic,true);assert.equal(report.paperEnabled,true);
 assert.equal(report.executionAuthorized,false);assert.equal(report.brokerCalls,0);
 assert.equal(report.certified,false);assert.equal(report.warning,'STAGED_DATA_UNVERIFIED_PAPER_SIMULATION_ONLY');
 assert.equal(report.reportComplete,true);assert.equal(report.eligibleCount,1);
 assert.equal(report.candidates[0].executionStatus,'NOT_EXECUTED');
 assert.equal(report.candidates[0].executionReason,'MISSED_FIRST_POST_SIGNAL_SESSION_NO_BACKFILL');
});

test('missing cycle details never fall back to a synthetic candidate or enable manual execution',()=>{
 const report=buildMkdPaperDisplay({business_day:'2026-12-11',status:'SUCCESS',order_count:0,
  details:{dataMode:'MKD_STAGED_PAPER',certified:false,eligible:5}},
  {...flags,brokerEnabled:true});
 assert.equal(report.paperEnabled,false);assert.equal(report.executionAuthorized,false);
 assert.equal(report.reportComplete,false);assert.equal(report.candidates.length,0);
 assert.equal(report.eligibleCount,5);assert.equal(report.reportBlockReason,'PAPER_CANDIDATE_DETAILS_NOT_RECORDED_FOR_CYCLE');
});

test('no prior cycle is visibly pending without invented financial or signal data',()=>{
 const report=buildMkdPaperDisplay(null,flags);
 assert.equal(report.status,'NOT_RUN');assert.equal(report.businessDay,null);
 assert.equal(report.cash,500);assert.equal(report.equity,500);
 assert.equal(report.eligibleCount,0);assert.deepEqual(report.candidates,[]);
 assert.equal(report.certified,false);assert.equal(report.executionAuthorized,false);
});

test('a blocked cycle is a complete report with its hard blockers and no invented candidates',()=>{
 const report=buildMkdPaperDisplay({business_day:'2026-12-11',status:'BLOCKED',order_count:0,
  details:{dataMode:'MKD_STAGED_PAPER',certified:false,blocked:true,
   reasons:['BENCHMARK_QUALITY_PROVENANCE_OR_MIC_CALENDAR_INCOMPLETE']}},flags);
 assert.equal(report.reportComplete,true);assert.equal(report.reportBlockReason,null);
 assert.equal(report.candidates.length,0);assert.equal(report.eligibleCount,0);
 assert.deepEqual(report.blockReasons,['BENCHMARK_QUALITY_PROVENANCE_OR_MIC_CALENDAR_INCOMPLETE']);
});
