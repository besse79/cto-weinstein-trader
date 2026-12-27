"""Private research only. Derived from local 4aa48fe and 6b7fbe5.
Run python3 -m src.research_v13 < panel.json to emit a deterministic daily audit.
No persistence, broker or PAPER access. Evidence hashes do not authenticate providers.
"""
import json, hashlib, math, sys
from copy import deepcopy
from datetime import datetime, date
from pathlib import Path
PRODUCT = "W"
P = {'version': '11.0', 'paper': False, 'initial': 500, 'fixed': 0.5, 'slippage': 0.001, 'fx': 0.001, 'stress': [1, 2], 'years': [1, 3, 5, 10], 'reference': {'USD': {'SPY': 1}, 'EUR': {'EXSA.DE': 1}, 'MIX': {'SPY': 0.5, 'EXSA.DE': 0.5}}, 'strategies': {'W': {'signal': 'tendance et momentum hebdomadaires', 'entry': 'ouverture semaine suivante', 'exit': 'stop bas 8 semaines, gap inclus, durée 12 semaines', 'positions': 4, 'risk': 0.01, 'allocation': 0.25, 'monitor': 'position-watch indépendant'}}}
def require(ok, message='invalid evidence'):
    if not ok:
        raise ValueError(message)


def num(x):
    require(type(x) in (float, int) and math.isfinite(x) and x >= 0)
    return x


def stamp(s):
    t = datetime.fromisoformat(s)
    require(t.utcoffset() is not None)
    return t


def digest(obj):
    return hashlib.sha256(json.dumps(obj,sort_keys=True,allow_nan=False).encode()).hexdigest()


def evaluate(n, k, d, history, ccy):
    q = d['quotes'][k]
    p = num(q['raw'])
    require(p > 0)
    require(ccy == 'EUR')
    weeks = history[-30:]
    if len(weeks) < 30:
        return (None, False, 'warmup')
    ma = sum((x[0] for x in weeks)) / 30
    momentum = p / weeks[-13][0] - 1
    stop = min((x[1] for x in weeks[-8:]))
    buy = d['week_end'] and d['regime'] == 'risk_on' and (p > ma) and (momentum > 0)
    return ((momentum, stop) if buy else None, d['week_end'] and p < ma, 'trend')

def simulate(f, n):
    cfg = P['strategies'][n]
    symbols = sorted(f['universes'][n])
    require(symbols and len(symbols) == len(set(symbols)))
    history = {k: [] for k in symbols}
    if 'warmup' in f:
        last = ''
        for bar in f['warmup'][n]:
            require(last < bar['date'] < f['calendar'][0])
            last = bar['date']
            for k in symbols:
                q = bar['quotes'][k]
                require(stamp(q['known']).date().isoformat() == last and stamp(q['known']) < stamp(f['days'][0]['close']) and (num(q['raw']) > 0))
                require(0 < num(q['low']) <= q['raw'])
                history[k].append((q['raw'], q['low']))
        require(len(f['warmup'][n]) >= (30 if n == 'W' else 252))
    lows, book, pending = ({}, {}, {})
    cash, accrued, nav = (500.0, 0.0, 500.0)
    trace = []
    for i, d in enumerate(f['days']):
        quotes = d['quotes']
        orders, notes = ([], {})
        for k in symbols:
            q = quotes[k]
            require(type(d['week_end']) is bool and 0 < num(q['low']) <= min(num(q['open']), q['raw']))
            lows[k] = min(lows.get(k, q['low']), q['low'])
            if d['week_end']:
                history[k].append((q['raw'], lows.pop(k)))
            if k in book:
                accrued += book[k][0] * num(q['gross_ex']) * rate(f, d, k)
        for k, (units, stop, start) in book.items():
            if quotes[k]['low'] <= stop and k not in pending:
                pending[k] = (-units, stop, 'stop')
        for k, (qty, stop, reason) in sorted(pending.items(), key=lambda x: x[1][0]):
            q = quotes[k]
            raw = q['raw']
            prev = f['days'][i - 1]['close']
            order = dict(symbol=k, signal=prev, available=prev, engine=f['engines'][n], reason=reason)
            raw = min(stop, q['open']) if reason == 'stop' else q['open']
            if qty > 0 and (raw <= stop or d['regime'] != 'risk_on'):
                notes[k] = 'cancelled gap/regime'
                continue
            order.update(raw_fill=raw, filled=d['close'] if reason == 'stop' else d['opened'])
            price = raw * rate(f, d, k)
            cost = P['slippage'] + (P['fx'] if f['currency'][k] == 'USD' else 0)
            if qty > 0:
                if q['low'] <= stop:
                    raise ValueError('intraday entry and stop require two fills')
                if qty * price * (1 + 2 * cost) + 1 > cash:
                    notes[k] = 'insufficient cash'
                    continue
                book[k] = (qty, stop, d['date'])
            else:
                require(book.pop(k)[0] == -qty)
            cash -= qty * price + P['fixed'] + abs(qty) * price * cost
            orders.append(dict(order, quantity=qty))
        nav = cash + accrued + sum((v[0] * quotes[k]['raw'] * rate(f, d, k) for k, v in book.items()))
        d['orders'][n] = orders
        d['accounts'][n] = dict(cash=cash, positions={k: v[0] for k, v in book.items()}, nav=nav)
        pending, candidates = ({}, {})
        for k in symbols:
            p = quotes[k]['raw']
            try:
                entry, exit_now, detail = evaluate(n, k, d, history[k], f['currency'][k])
            except (KeyError, ValueError, TypeError, ArithmeticError) as err:
                notes[k] = 'blocked ' + str(err)
                if k in book:
                    raise ValueError(f'{n} held evidence missing {k}') from err
                continue
            notes.setdefault(k, detail)
            if k in book:
                units, stop, start = book[k]
                expired = (date.fromisoformat(d['date']) - date.fromisoformat(start)).days >= 84
                if exit_now or expired or p <= stop:
                    pending[k] = (-units, stop, 'exit')
            elif entry and (not any((o['symbol'] == k for o in orders))):
                candidates[k] = entry
        ranked = sorted(candidates, key=lambda k: -candidates[k][0])
        reserve = cash
        for k in ranked[:cfg['positions'] - len(book)]:
            p, stop = (quotes[k]['raw'], candidates[k][1])
            budget = min(reserve, nav * cfg['allocation'])
            loss = (p - stop + 0.004 * p) * rate(f, d, k)
            qty = min((budget - 1) / (p * rate(f, d, k) * 1.004), (nav * cfg.get('risk', 0.02) - 2) / loss)
            qty = math.floor(qty * 1000000.0) / 1000000.0
            if qty > 0:
                reserve -= 1 + qty * p * rate(f, d, k) * 1.004
                pending[k] = (qty, stop, 'entry')
        trace.append(dict(date=d['date'], product=n, notes=notes, pending={k: list(v) for k, v in pending.items()}, orders=orders, account=d['accounts'][n]))
    return trace

def rate(f, d, k):
    return 1 if f['currency'][k] == 'EUR' else num(d['eur_per_usd'])


def scan(source):
    f = deepcopy(source)
    n = PRODUCT
    require(f['research_only'] is True and set(f['universes']) == {n})
    dates = f['calendar']
    require(dates and dates == sorted(set(dates)) == [d['date'] for d in f['days']])
    require(date.fromisoformat(f['calibration_end']) < stamp(f['freeze']).date() < date.fromisoformat(dates[0]))
    require(f['basis'] == 'raw+gross_ex')
    previous = f['freeze']
    for d in f['days']:
        require('orders' not in d and 'accounts' not in d and d['actions_complete'] is True)
        require(stamp(d['regime_known']) <= stamp(previous) < stamp(d['close']))
        require(stamp(d['close']).date().isoformat() == d['date'])
        previous = d['close']
        if any(f['currency'][k] == 'USD' for k in f['universes'][n]):
            require(stamp(d['fx_known']).date().isoformat() == d['date'] and stamp(d['fx_known']) <= stamp(d['close']))
        for k in f['universes'][n]:
            q = d['quotes'][k]
            require(stamp(q['known']).date().isoformat() == d['date'] and stamp(q['known']) <= stamp(d['close']) and num(q['raw']) > 0)
            require(f['currency'][k] in ('EUR','USD') and rate(f,d,k)>0)
        d.update(orders={}, accounts={})
    f['engines'] = {n: hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
    trace = simulate(f,n)
    return dict(product=n, research_only=True, paper=False, certified=False,
                engine=f['engines'][n], source=digest(source), trace=trace)


if __name__ == '__main__':
    try:
        print(json.dumps(scan(json.load(sys.stdin)), allow_nan=False, sort_keys=True))
    except (ValueError, KeyError, TypeError, ArithmeticError, IndexError) as error:
        sys.exit(f"Invalid research panel: {error}")
