<?php

use App\Http\Controllers\PosWebLoginController;
use Illuminate\Support\Facades\Route;

Route::get('/', fn () => redirect()->route('login'));
Route::get('/login', [PosWebLoginController::class, 'page'])->name('login');
Route::get('/pos/logo', [PosWebLoginController::class, 'logo']);
Route::get('/pos/login-context', [PosWebLoginController::class, 'context']);
Route::middleware('auth')->group(function (): void {
    Route::get('/pos/session', [PosWebLoginController::class, 'session']);
    Route::get('/pos/open', [PosWebLoginController::class, 'open']);
});
