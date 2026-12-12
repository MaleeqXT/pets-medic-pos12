<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class PosWebLoginController extends Controller
{
    public function page(): BinaryFileResponse
    {
        return response()->file(resource_path('pos/login.html'), [
            'Cache-Control' => 'no-store',
            'Content-Type' => 'text/html; charset=UTF-8',
            'Content-Security-Policy' => "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
        ]);
    }

    public function logo(): BinaryFileResponse
    {
        return response()->file(base_path('src/assets/brand/pm-badge.png'));
    }

    public function context(Request $request): JsonResponse
    {
        return response()->json([
            'csrfToken' => $request->session()->token(),
            'signedIn' => $request->user() !== null,
        ])->header('Cache-Control', 'no-store');
    }

    public function session(Request $request): JsonResponse
    {
        $user = $request->user();

        return response()->json([
            'posUserId' => $user->pos_user_id,
            'posKey' => $user->pos_key,
            'name' => $user->name,
            'username' => $user->username,
            'role' => $user->getRoleNames()->first(),
            'permissions' => $user->posPermissions(),
            'csrfToken' => $request->session()->token(),
        ])->header('Cache-Control', 'no-store');
    }

    public function open(Request $request): RedirectResponse
    {
        $port = config($request->query('desk') === 'live' ? 'pos.live_port' : 'pos.practice_port');
        $host = $request->getHost();
        abort_unless($host === 'localhost' || filter_var($host, FILTER_VALIDATE_IP), 400);
        $address = str_contains($host, ':') ? "[{$host}]" : $host;

        return redirect()->away("{$request->getScheme()}://{$address}:{$port}/");
    }
}
