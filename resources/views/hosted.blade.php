<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="refresh" content="120">
    <title>Pets Medic POS · online</title>
    <style>
        * { box-sizing: border-box; }
        body { font-family: "Segoe UI", system-ui, sans-serif; background: #eef1f4; margin: 0; padding: 14px; color: #1d2733; }
        .wrap { max-width: 980px; margin: 0 auto; }
        header { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 10px; }
        h1 { font-size: 18px; margin: 0; }
        .muted { color: #5b6675; font-size: 12.5px; }
        .pills { display: flex; gap: 6px; overflow-x: auto; padding: 4px 0 10px; scrollbar-width: none; }
        .pills a { flex: 0 0 auto; padding: 7px 13px; border-radius: 99px; background: #fff; color: #1d2733; text-decoration: none; font-size: 13.5px; border: 1px solid #dde3ea; }
        .pills a.on { background: #1d2733; color: #fff; border-color: #1d2733; }
        .biz { background: #fff; border-radius: 14px; margin-bottom: 14px; overflow: hidden; box-shadow: 0 2px 14px rgba(0,0,0,.06); }
        .biz > h2 { margin: 0; padding: 11px 14px; font-size: 16px; color: #fff; display: flex; justify-content: space-between; align-items: baseline; }
        .biz.pets_medic > h2 { background: #0f6b55; }
        .biz.khosa_traders > h2 { background: #1f4f9e; }
        .biz > h2 small { font-weight: 400; font-size: 12px; opacity: .85; }
        .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; padding: 12px; }
        .br { border: 1px solid #e4e8ee; border-radius: 12px; padding: 10px 12px; }
        .br.all { background: #f6f8fa; border-style: dashed; }
        .br h3 { margin: 0 0 6px; font-size: 14.5px; display: flex; justify-content: space-between; }
        .figs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px; }
        .f span { display: block; font-size: 11.5px; color: #5b6675; }
        .f b { font-size: 16px; }
        .f.big b { font-size: 20px; }
        .neg { color: #b42318; }
        .pos { color: #0b7a3b; }
        table { width: 100%; border-collapse: collapse; font-size: 13px; }
        th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid #e4e8ee; }
        .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; background: #b42318; }
        .dot.g { background: #0b7a3b; } .dot.a { background: #d68a00; }
        .card { background: #fff; border-radius: 14px; padding: 12px 14px; box-shadow: 0 2px 14px rgba(0,0,0,.06); margin-bottom: 14px; }
        .note { background: #fff7e6; border: 1px solid #f3d08a; border-radius: 10px; padding: 10px 12px; font-size: 13.5px; margin-bottom: 12px; }
        button { white-space: nowrap; font-size: 13px; padding: 7px 12px; border-radius: 8px; border: 1px solid #c7ced6; background: #fff; cursor: pointer; }
    </style>
</head>
<body>
@php
    $rs = fn ($v) => 'Rs '.number_format((float) $v);
@endphp
<div class="wrap">
    <header>
        <div>
            <h1>Pets Medic POS · online</h1>
            <div class="muted">{{ $user->name }} · {{ $d['label'] }} ({{ $d['from'] === $d['to'] ? $d['from'] : $d['from'].' to '.$d['to'] }})</div>
        </div>
        <form method="post" action="/logout">@csrf<button type="submit">Sign out</button></form>
    </header>

    <nav class="pills">
        @foreach (\App\Support\HostedDashboard::PERIODS as $k => $label)
            <a href="?p={{ $k }}" class="{{ $d['period'] === $k ? 'on' : '' }}">{{ $label }}</a>
        @endforeach
    </nav>

    @if ($d['problem'])
        <div class="note">{{ $d['problem'] }}</div>
    @endif

    @foreach ($d['businesses'] as $biz)
        <section class="biz {{ $biz['key'] }}">
            <h2>{{ $biz['name'] }} <small>{{ count($biz['branches']) }} {{ count($biz['branches']) === 1 ? 'branch' : 'branches' }}</small></h2>
            <div class="grid">
                @foreach (count($biz['branches']) > 1 ? [...$biz['branches'], $biz['total']] : $biz['branches'] as $b)
                    <div class="br {{ $b['code'] === 'ALL' ? 'all' : '' }}">
                        <h3><span>{{ $b['name'] }}</span><span class="muted">{{ number_format($b['bills']) }} {{ $b['bills'] == 1 ? 'bill' : 'bills' }}{{ $biz['key'] === 'pets_medic' ? ' · '.number_format($b['clinic_visits']).' '.($b['clinic_visits'] == 1 ? 'visit' : 'visits') : '' }}</span></h3>
                        <div class="figs">
                            <div class="f big"><span>Total sale</span><b>{{ $rs($b['total_sale']) }}</b></div>
                            <div class="f big"><span>Total profit</span><b class="{{ $b['net_profit'] < 0 ? 'neg' : 'pos' }}">{{ $rs($b['net_profit']) }}</b></div>
                            <div class="f"><span>Returns</span><b>{{ $rs($b['returns']) }}</b></div>
                            <div class="f"><span>Expenses</span><b>{{ $rs($b['expenses']) }}</b></div>
                            <div class="f"><span>Online received</span><b>{{ $rs($b['online_received']) }}</b></div>
                            <div class="f"><span>Cash received</span><b>{{ $rs($b['cash_received']) }}</b></div>
                            <div class="f"><span>Customers owe</span><b class="{{ $b['owed'] > 0 ? 'neg' : '' }}">{{ $rs($b['owed']) }}</b></div>
                        </div>
                    </div>
                @endforeach
            </div>
        </section>
    @endforeach

    <div class="card">
        <b>Last heard from each branch</b>
        <table>
            <thead><tr><th>Branch</th><th>Last sent</th></tr></thead>
            <tbody>
            @forelse ($d['status'] as $s)
                <tr>
                    <td><span class="dot {{ $s['minutes'] === null ? '' : ($s['minutes'] < 15 ? 'g' : ($s['minutes'] < 24 * 60 ? 'a' : '')) }}"></span>{{ $s['name'] }}</td>
                    <td>{{ $s['last_sent'] ?? 'never' }}{{ $s['minutes'] !== null ? ' ('.($s['minutes'] < 60 ? $s['minutes'].' min' : intdiv($s['minutes'], 60).' h').' ago)' : '' }}</td>
                </tr>
            @empty
                <tr><td colspan="2">
                    @if ($branches->isEmpty())
                        No branch key made yet: <code>php artisan pos:sync-key ST</code>
                    @else
                        Keys are made; no branch has sent its books yet.
                    @endif
                </td></tr>
            @endforelse
            </tbody>
        </table>
        <p class="muted">A branch sends its entries as soon as its PC has internet. Figures refresh every 2 minutes. For ledgers and details, ask Claude (connector <b>{{ url('/mcp') }}</b>, Admin login).</p>
    </div>
</div>
</body>
</html>
