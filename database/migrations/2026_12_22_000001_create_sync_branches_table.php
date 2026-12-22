<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Online sync received by Laravel itself (shared hosting has no Node): one row per branch PC that
 * sends its books. The books themselves are kept as one SQLite copy per branch (App\Support\BranchStore).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('sync_branches', function (Blueprint $table): void {
            $table->string('code', 12)->primary();
            $table->string('key_hash', 64); // sha256 of the branch key; the key itself is shown once
            $table->unsignedInteger('epoch')->default(0);
            $table->string('schema_sig', 64)->nullable();
            $table->unsignedInteger('schema_version')->default(0);
            $table->json('info')->nullable();
            $table->unsignedBigInteger('rows')->default(0);
            $table->timestamp('last_seen')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('sync_branches');
    }
};
