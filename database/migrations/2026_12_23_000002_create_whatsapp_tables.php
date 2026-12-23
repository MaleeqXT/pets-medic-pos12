<?php

use App\Support\PosAccess;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    /** Settings per business, who agreed to messages, and every message tried. No foreign keys: on some PCs the users table is MyISAM. */
    public function up(): void
    {
        Schema::create('whatsapp_settings', function (Blueprint $table): void {
            $table->id();
            $table->string('business', 20)->unique();
            $table->boolean('enabled')->default(false);
            $table->timestamp('enabled_since')->nullable();
            $table->string('frequency', 10)->default('monthly'); // monthly | weekly | dates
            $table->unsignedTinyInteger('send_day')->default(31); // 31 = the last day of the month
            $table->unsignedTinyInteger('weekday')->default(1); // 1 = Monday
            $table->json('dates')->nullable();
            $table->string('send_time', 5)->default('11:00');
            $table->string('store_name', 60);
            $table->string('country_code', 4)->default('92');
            $table->text('message');
            $table->string('language', 10)->default('en');
            // what Meta has: the message as it was sent for approval, and what it said
            $table->string('template_name', 120)->nullable();
            $table->text('template_message')->nullable();
            $table->string('template_status', 30)->nullable();
            $table->string('template_note', 500)->nullable();
            $table->string('done_key', 40)->nullable(); // the last day that was sent completely
            $table->timestamps();
        });
        Schema::create('whatsapp_contacts', function (Blueprint $table): void {
            $table->id();
            $table->string('business', 20);
            $table->string('branch_code', 12);
            $table->unsignedBigInteger('party_id');
            $table->boolean('consent')->default(false);
            $table->timestamp('consent_at')->nullable();
            $table->unsignedBigInteger('consent_by')->nullable();
            $table->timestamps();
            $table->unique(['business', 'branch_code', 'party_id'], 'whatsapp_contacts_account');
        });
        Schema::create('whatsapp_reminder_logs', function (Blueprint $table): void {
            $table->id();
            $table->string('business', 20);
            $table->string('branch_code', 12);
            $table->unsignedBigInteger('customer_id'); // parties.id in that branch's books
            $table->string('customer_name');
            $table->string('billing_period', 7); // 2026-12
            $table->string('phone_number', 20)->nullable();
            $table->decimal('previous_balance', 14, 2)->default(0);
            $table->decimal('new_credit', 14, 2)->default(0);
            $table->decimal('payments_received', 14, 2)->default(0);
            $table->decimal('outstanding_balance', 14, 2);
            $table->string('message_type', 10); // automatic | manual
            // automatic only: one row per customer and sending day, whatever runs twice
            $table->string('auto_key', 90)->nullable()->unique();
            $table->string('status', 12)->default('pending'); // pending sending sent delivered read failed skipped
            $table->string('whatsapp_message_id', 191)->nullable()->unique();
            $table->unsignedTinyInteger('attempts')->default(0);
            $table->string('error_message', 500)->nullable();
            $table->unsignedBigInteger('sent_by')->nullable();
            $table->timestamp('sent_at')->nullable();
            $table->timestamp('delivered_at')->nullable();
            $table->timestamps();
            $table->index(['business', 'branch_code', 'customer_id', 'id'], 'whatsapp_logs_customer');
            $table->index(['business', 'billing_period', 'status'], 'whatsapp_logs_period');
        });
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        PosAccess::install();
    }

    public function down(): void
    {
        Schema::dropIfExists('whatsapp_reminder_logs');
        Schema::dropIfExists('whatsapp_contacts');
        Schema::dropIfExists('whatsapp_settings');
        Permission::where('name', 'admin.whatsapp')->delete();
    }
};
