<?php

namespace App\Http\Controllers;

use App\Support\HostedDashboard;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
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
            'branches' => $user->posBranches(),
            'business' => $user->posBusiness(),
            'viewOnly' => $user->isPosViewOnly(),
            'csrfToken' => $request->session()->token(),
        ])->header('Cache-Control', 'no-store');
    }

    public function open(Request $request): RedirectResponse|Response
    {
        // Claude's connector sent the person here to sign in: back to "allow Claude?" (routes/ai.php)
        $intended = (string) $request->session()->get('url.intended', '');
        if (str_starts_with($intended, url('/oauth/authorize'))) {
            $request->session()->forget('url.intended');

            return redirect()->to($intended);
        }

        // Shared hosting (no Node): this site only receives the branches' books and serves Claude.
        if (config('pos.hosted')) {
            // the phone page: each business and branch apart (App\Support\HostedDashboard)
            return response()->view('hosted', [
                'branches' => HostedDashboard::keys(),
                'user' => $request->user(),
                'd' => HostedDashboard::build($request->user(), (string) $request->query('p', 'today')),
            ])->header('Cache-Control', 'no-store');
        }

        // Online (owner, 2026-12-16): the dashboard is on this same https address, behind Caddy.
        $public = config('pos.public_url');
        if ($public && strcasecmp((string) parse_url($public, PHP_URL_HOST), $request->getHost()) === 0) {
            return redirect()->to('/src/renderer/index.html');
        }

        // Only the real books are running (Start Pets Medic.cmd): signing in on this address opens them,
        // not the practice books' empty port.
        $live = $request->query('desk') === 'live'
            || (! $this->answers(config('pos.practice_port')) && $this->answers(config('pos.live_port')));
        $port = config($live ? 'pos.live_port' : 'pos.practice_port');
        $host = $request->getHost();
        abort_unless($host === 'localhost' || filter_var($host, FILTER_VALIDATE_IP), 400);
        $address = str_contains($host, ':') ? "[{$host}]" : $host;

        return redirect()->away("{$request->getScheme()}://{$address}:{$port}/");
    }

    /** Is a POS server listening on this port of this PC? */
    private function answers(int $port): bool
    {
        $socket = @fsockopen('127.0.0.1', $port, $code, $message, 0.3);

        return $socket !== false && fclose($socket);
    }
}
