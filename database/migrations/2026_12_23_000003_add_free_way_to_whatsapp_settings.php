<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** free = the shop's own WhatsApp, one click per customer, no cost; api = Meta's paid service, by itself. */
    public function up(): void
    {
        Schema::table('whatsapp_settings', function (Blueprint $table): void {
            $table->string('mode', 5)->default('free')->after('business');
        });
    }

    public function down(): void
    {
        Schema::table('whatsapp_settings', fn (Blueprint $table) => $table->dropColumn('mode'));
    }
};
