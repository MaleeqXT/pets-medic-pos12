<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** Which other branches everyone with this role may see, besides those ticked for the person. */
    public function up(): void
    {
        Schema::table('roles', function (Blueprint $table): void {
            $table->json('branches')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('roles', function (Blueprint $table): void {
            $table->dropColumn('branches');
        });
    }
};
