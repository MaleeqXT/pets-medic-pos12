<?php

use App\Http\Controllers\SyncController;
use Illuminate\Support\Facades\Route;

// Online sync from the shop PCs (src/db/sync.js calls <site>/v1/...). No session, no CSRF: the
// branch key in the Authorization header is the only way in.
Route::get('/v1/health', [SyncController::class, 'health']);
Route::post('/v1/push', [SyncController::class, 'push'])->middleware('throttle:120,1');
