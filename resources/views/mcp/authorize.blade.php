<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Allow Claude to read the books?</title>
    <style>
        body { font-family: "Segoe UI", system-ui, sans-serif; background: #eef1f4; margin: 0; display: grid; place-items: center; min-height: 100vh; color: #1d2733; }
        .card { background: #fff; border-radius: 14px; padding: 28px; max-width: 420px; width: calc(100% - 32px); box-shadow: 0 4px 24px rgba(0,0,0,.08); }
        h1 { font-size: 20px; margin: 0 0 12px; }
        p, li { font-size: 14px; line-height: 1.5; }
        .row { display: flex; gap: 10px; margin-top: 20px; }
        button { flex: 1; font-size: 15px; padding: 11px; border-radius: 9px; border: 1px solid #0f6b55; cursor: pointer; }
        .ok { background: #0f6b55; color: #fff; }
        .no { background: #fff; color: #0f6b55; }
    </style>
</head>
<body>
<div class="card">
    <h1>Allow {{ $client->name }} to read the books?</h1>
    <p>Signed in as <b>{{ $user->name }}</b>. Claude will be able to read:</p>
    <ul>
        <li>customer and supplier ledgers and balances</li>
        <li>sales, returns, expenses and profit</li>
        <li>day entries and stock</li>
    </ul>
    <p>Both businesses and every branch, each kept apart. Claude cannot add, change or delete anything.</p>
    @if (! $user->isPosAdmin())
    <p style="color:#b42318"><b>Only the Admin login can connect Claude.</b> Claude sees both businesses and every branch. Sign out and sign in with the Admin account.</p>
    <div class="row">
        <form method="post" action="{{ route('passport.authorizations.deny') }}" style="flex:1;display:flex">
            @csrf
            @method('DELETE')
            <input type="hidden" name="state" value="{{ $request->state }}">
            <input type="hidden" name="client_id" value="{{ $client->getKey() }}">
            <input type="hidden" name="auth_token" value="{{ $authToken }}">
            <button class="no" type="submit">Back to Claude</button>
        </form>
    </div>
    @else
    <div class="row">
        <form method="post" action="{{ route('passport.authorizations.deny') }}" style="flex:1;display:flex">
            @csrf
            @method('DELETE')
            <input type="hidden" name="state" value="{{ $request->state }}">
            <input type="hidden" name="client_id" value="{{ $client->getKey() }}">
            <input type="hidden" name="auth_token" value="{{ $authToken }}">
            <button class="no" type="submit">No</button>
        </form>
        <form method="post" action="{{ route('passport.authorizations.approve') }}" style="flex:1;display:flex">
            @csrf
            <input type="hidden" name="state" value="{{ $request->state }}">
            <input type="hidden" name="client_id" value="{{ $client->getKey() }}">
            <input type="hidden" name="auth_token" value="{{ $authToken }}">
            <button class="ok" type="submit">Allow</button>
        </form>
    </div>
    @endif
</div>
</body>
</html>
