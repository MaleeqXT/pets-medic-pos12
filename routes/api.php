<?php

use App\Http\Controllers\BooksController;
use App\Http\Controllers\BranchController;
use App\Http\Controllers\ProductController;
use App\Http\Middleware\RequirePosToken;
use Illuminate\Support\Facades\Route;

Route::middleware(RequirePosToken::class)->prefix('branches')->group(function (): void {
    Route::get('/', [BranchController::class, 'index']);
    Route::post('/sync', [BranchController::class, 'sync']);
});
Route::middleware(RequirePosToken::class)->post('/products/sync', [ProductController::class, 'sync']);
Route::middleware(RequirePosToken::class)->post('/books/sync', [BooksController::class, 'sync']);
