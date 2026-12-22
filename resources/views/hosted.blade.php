<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Pets Medic POS · online</title>
    <style>
        body { font-family: "Segoe UI", system-ui, sans-serif; background: #eef1f4; margin: 0; padding: 24px; color: #1d2733; }
        .card { background: #fff; border-radius: 14px; padding: 24px; max-width: 640px; margin: 0 auto; box-shadow: 0 4px 24px rgba(0,0,0,.08); }
        h1 { font-size: 20px; margin: 0 0 6px; }
        table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 14px; }
        th, td { text-align: left; padding: 8px; border-bottom: 1px solid #e4e8ee; }
        .muted { color: #5b6675; font-size: 13px; }
        form { margin-top: 16px; }
        button { font-size: 14px; padding: 8px 14px; border-radius: 8px; border: 1px solid #0f6b55; background: #fff; color: #0f6b55; cursor: pointer; }
    </style>
</head>
<body>
<div class="card">
    <h1>Pets Medic POS · online</h1>
    <p class="muted">Signed in as {{ $user->name }}. The shops send their books here when they have internet. Ask Claude (connector <b>{{ url('/mcp') }}</b>) for ledgers, balances and sales.</p>
    <table>
        <thead><tr><th>Branch</th><th>Last sent</th><th>Rows received</th></tr></thead>
        <tbody>
        @forelse ($branches as $b)
            <tr><td>{{ $b->code }}</td><td>{{ $b->last_seen ?? 'never' }}</td><td>{{ number_format($b->rows) }}</td></tr>
        @empty
            <tr><td colspan="3">No branch key made yet: <code>php artisan pos:sync-key ST</code></td></tr>
        @endforelse
        </tbody>
    </table>
    <form method="post" action="/logout">@csrf<button type="submit">Sign out</button></form>
</div>
</body>
</html>
