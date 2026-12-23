<?php

use App\Http\Controllers\PosAccessController;
use App\Http\Controllers\PosWebLoginController;
use App\Http\Controllers\WhatsappController;
use App\Http\Middleware\RequireActiveAccount;
use App\Support\PosAccess;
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
    Route::get('/pos/riders', [PosAccessController::class, 'riders']);
    Route::post('/pos/users', [PosAccessController::class, 'storeUser']);
    Route::put('/pos/users/{user}', [PosAccessController::class, 'updateUser'])->whereNumber('user');
    Route::delete('/pos/users/{user}', [PosAccessController::class, 'destroyUser'])->whereNumber('user');
    Route::post('/pos/roles', [PosAccessController::class, 'storeRole']);
    Route::put('/pos/roles/{role}', [PosAccessController::class, 'updateRole'])->whereNumber('role');
    Route::delete('/pos/roles/{role}', [PosAccessController::class, 'destroyRole'])->whereNumber('role');
    // WhatsApp autobot (db:whatsapp)
    Route::prefix('/pos/whatsapp/{business}')->whereIn('business', PosAccess::BUSINESSES)->group(function (): void {
        Route::get('/', [WhatsappController::class, 'show']);
        Route::get('/due', [WhatsappController::class, 'due']);
        Route::post('/by-hand', [WhatsappController::class, 'byHand']);
        Route::put('/settings', [WhatsappController::class, 'saveSettings']);
        Route::post('/consent', [WhatsappController::class, 'consent']);
        Route::post('/send', [WhatsappController::class, 'send']);
        Route::post('/retry', [WhatsappController::class, 'retry']);
        Route::post('/history', [WhatsappController::class, 'history']);
        Route::post('/check', [WhatsappController::class, 'check'])->middleware('throttle:20,1');
        Route::post('/template', [WhatsappController::class, 'submit'])->middleware('throttle:5,1');
        Route::post('/test', [WhatsappController::class, 'test'])->middleware('throttle:5,1');
    });
    Route::put('/pos/password', [PosAccessController::class, 'changePassword'])->middleware('throttle:6,1');
});
