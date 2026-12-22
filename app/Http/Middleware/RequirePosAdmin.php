<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The Claude connector sees both businesses and every branch, so only an Admin login may use it. */
class RequirePosAdmin
{
    public function handle(Request $request, Closure $next): Response
    {
        if (! $request->user()?->isPosAdmin()) {
            return response()->json(['error' => 'Claude is only for the Admin login.'], 403);
        }

        return $next($request);
    }
}
