<?php

namespace App\Providers;

use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\ServiceProvider;
use Laravel\Fortify\Fortify;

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

        // An account that is switched off gets the same answer as a wrong password.
        Fortify::authenticateUsing(function (Request $request): ?User {
            $user = User::query()->where('username', $request->input('username'))->first();

            return $user?->active && Hash::check((string) $request->input('password'), $user->password) ? $user : null;
        });
    }
}
