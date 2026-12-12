<?php

use App\Http\Controllers\PosAccessController;
use App\Http\Controllers\PosWebLoginController;
use App\Http\Middleware\RequireActiveAccount;
use Illuminate\Support\Facades\Route;

Route::get('/', fn () => redirect()->route('login'));
Route::get('/login', [PosWebLoginController::class, 'page'])->name('login');
Route::get('/pos/logo', [PosWebLoginController::class, 'logo']);
Route::get('/pos/login-context', [PosWebLoginController::class, 'context']);
// auth.session signs an account out everywhere else when its password changes.
Route::middleware(['auth', 'auth.session', RequireActiveAccount::class])->group(function (): void {
    Route::get('/pos/session', [PosWebLoginController::class, 'session']);
    Route::get('/pos/open', [PosWebLoginController::class, 'open']);

    // User management: called by the POS server for the person signed in (src/web/laravel-auth.js).
    Route::get('/pos/access', [PosAccessController::class, 'index']);
    Route::post('/pos/users', [PosAccessController::class, 'storeUser']);
    Route::put('/pos/users/{user}', [PosAccessController::class, 'updateUser'])->whereNumber('user');
    Route::delete('/pos/users/{user}', [PosAccessController::class, 'destroyUser'])->whereNumber('user');
    Route::post('/pos/roles', [PosAccessController::class, 'storeRole']);
    Route::put('/pos/roles/{role}', [PosAccessController::class, 'updateRole'])->whereNumber('role');
    Route::delete('/pos/roles/{role}', [PosAccessController::class, 'destroyRole'])->whereNumber('role');
    Route::put('/pos/password', [PosAccessController::class, 'changePassword'])->middleware('throttle:6,1');
});
