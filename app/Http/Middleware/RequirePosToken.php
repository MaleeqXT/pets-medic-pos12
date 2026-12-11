<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class RequirePosToken
{
    public function handle(Request $request, Closure $next): Response
    {
        $token = config('pos.branch_token');

        if (! is_string($token) || $token === '' || ! hash_equals($token, $request->bearerToken() ?? '')) {
            return response()->json(['message' => 'POS authentication required.'], 401);
        }

        return $next($request);
    }
}
