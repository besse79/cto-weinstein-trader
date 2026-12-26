import {json} from 'node:stream/consumers';
import {watch} from '../src/position-watch.mjs';
import {watchDisplay} from '../src/watch-display.mjs';
const ledger = await json(process.stdin);
const report = await watch(ledger, 'http://127.0.0.1:8100');
console.log(JSON.stringify(watchDisplay(ledger, report)));
