// Display only. No fallback to a ledger mark, including for a single stale line.
export function watchDisplay(account, report) {
  if (report.executionAuthorized !== false || report.certified !== false ||
      !Number.isFinite(account.cash) || !Number.isFinite(account.equity) ||
      report.ledgerEquity !== account.equity || !account.positions.length ||
      account.positions.length !== report.positions.length) throw Error('WATCH_UNAVAILABLE');
  const days = new Set();
  const lines = report.positions.map((p, i) => {
    const ledger = account.positions[i];
    if (ledger.symbol !== p.symbol || ledger.quoteDate !== p.ledgerDay ||
        (p.day && (p.stop !== ledger.stop || !(p.close > 0) || p.value !== ledger.qty * p.close))) {
      throw Error('WATCH_MISMATCH');
    }
    days.add(p.day);
    const risk = p.risk === 'REVIEW' ? 'à examiner le ' + p.alerts.join(', ') :
      p.risk === 'NO_DAILY_BREACH' && p.gaps.length === 0 && p.freshness === 'CURRENT_EOD' ?
        'aucun franchissement observé' : 'état inconnu';
    const mark = p.day ? p.day + ' · ' + p.close + ' € · ' + p.provider + ' · ' +
      p.quality + ' · ' + p.freshness + (p.gaps.length ? ' · séances manquantes ' + p.gaps.join(', ') : '') :
      'cours indisponible';
    return p.symbol + ' · ' + mark + ' · stop ' + (ledger.stop > 0 ? ledger.stop + ' €' : 'absent') + ' · ' + risk;
  });
  const complete = days.size === 1 && report.positions.every(p => p.day && p.day >= p.ledgerDay &&
    p.day === p.expected && p.freshness === 'CURRENT_EOD');
  const amount = complete ? report.positions.reduce((sum,p) => sum + p.value, account.cash) : null;
  return {asOf: report.asOf, lines, indicativeEUR: Number.isFinite(amount) && amount === report.indicativeEUR ? amount : null};
}
