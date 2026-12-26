import {watch} from '../src/position-watch.mjs';
const response=await fetch('http://127.0.0.1:18371/status',{redirect:'error',signal:AbortSignal.timeout(15000)});
if(!response.ok)throw Error('W ledger unavailable');
const {W}=await response.json();
const result=await watch(W,'http://127.0.0.1:8100');
console.log(JSON.stringify(result));
if(result.positions.some(p=>p.risk!=='NO_DAILY_BREACH'))process.exitCode=2;
