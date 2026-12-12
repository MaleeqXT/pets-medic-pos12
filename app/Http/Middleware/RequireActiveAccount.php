<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** An account switched off by the admin stops working at once, also where it is already signed in. */
class RequireActiveAccount
{
    public function handle(Request $request, Closure $next): Response
    {
        abort_unless($request->user()?->active, 403, 'This account is switched off.');

        return $next($request);
    }
}
