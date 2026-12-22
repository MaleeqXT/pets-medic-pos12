<?php

namespace App\Providers;

use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\ServiceProvider;
use Laravel\Fortify\Fortify;
use Laravel\Passport\Passport;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        Schema::defaultStringLength(191);

        // The Claude connector (routes/ai.php): the page that asks "let Claude read the books?",
        // short tokens that Claude renews, and a renewal that runs out after a month without use.
        Passport::authorizationView('mcp.authorize');
        Passport::tokensExpireIn(now()->addHours(8));
        Passport::refreshTokensExpireIn(now()->addDays(30));

        // An account that is switched off gets the same answer as a wrong password.
        Fortify::authenticateUsing(function (Request $request): ?User {
            $user = User::query()->where('username', $request->input('username'))->first();

            return $user?->active && Hash::check((string) $request->input('password'), $user->password) ? $user : null;
        });
    }
}
