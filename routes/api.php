<?php

use App\Http\Controllers\BranchController;
use App\Http\Middleware\RequirePosToken;
use Illuminate\Support\Facades\Route;

Route::middleware(RequirePosToken::class)->prefix('branches')->group(function (): void {
    Route::get('/', [BranchController::class, 'index']);
    Route::post('/sync', [BranchController::class, 'sync']);
});
