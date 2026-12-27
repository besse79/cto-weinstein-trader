import {scanWeinstein} from './weinstein.mjs';
import {readFileSync} from 'node:fs';

const panel = JSON.parse(readFileSync(0,'utf8'));
const assets = panel.universes.W;
const series = new Map([...assets, 'EXSA.DE'].map(k => [k, []]));
const results = [];
const history = panel.warmup?.W ?? [];
for (const day of history.concat(panel.days)) {
  for (const [symbol, bars] of series) {
    const {open, high, low, raw, volume} = day.quotes[symbol];
    bars.push({day:day.date, open, high, low, close:raw, volume});
  }
  if (day.date < panel.calendar[0]) continue;
  // The native cutoff excludes the current week even on Friday.
  results.push(day.week_end ? Object.fromEntries(assets.map(k => [
    k, scanWeinstein(series.get(k), {asOf:day.date, benchmarkDaily:series.get('EXSA.DE')})
  ])) : {});
}
process.stdout.write(JSON.stringify(results));
