/** The supplemental non-Yahoo session is an archived observation only.
 * Never infer historical availability from the date of the quote.
 */
export function validateResearchBenchmark(benchmark,latest,observedAt){
 if(benchmark?.symbol!=='EXSA.DE'||benchmark.currency!=='EUR'||benchmark.mic!=='XETR'||
    !Array.isArray(benchmark.daily)||benchmark.daily.length<250||
    benchmark.daily.at(-1)?.day!==latest)throw Error('Invalid benchmark');
 const day='2025-10-24';
 if(benchmark.daily[0]?.day>day||latest<day)return null;
 const matches=benchmark.daily.filter(x=>x.day===day);
 const bar=matches[0];
 if(matches.length!==1||bar.provider!=='Financial Times'||bar.mic!=='XETR'||bar.currency!=='EUR'||
    bar.digest!=='fd2dc014d3577bfdf4d63cc1191a86c2f224fe637a834a72e85bbb30eec7a195'||
    bar.paper_eligible!==false||bar.certified!==false||bar.matched_surrounding_sessions!==4||
    bar.open!==57.12||bar.high!==57.17||bar.low!==56.82||bar.close!==57.08||bar.volume!==102455||
    !(Date.parse(bar.observed_at)<=Date.parse(observedAt)))throw Error('Invalid EXSA supplement');
 return {day,provider:bar.provider,digest:bar.digest,observedAt:bar.observed_at,
  historicalAvailabilityVerified:false,paperEligible:false};
}

// A weekend request cannot promote a Thursday snapshot into a full week.
// Friday holidays stay conservative without a verified trading calendar.
export function researchAsOf(requestDay, latest) {
 for (const value of [requestDay, latest]) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value)
   throw Error('Invalid research day');
 }
 if (latest > requestDay) throw Error('Future research day');
 const next = new Date(Date.parse(latest) + 86400000).toISOString().slice(0,10);
 return next < requestDay ? next : requestDay;
}
