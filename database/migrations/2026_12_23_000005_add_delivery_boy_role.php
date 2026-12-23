<?php

use App\Support\PosAccess;
use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    /** Khosa Traders deliveries (owner, 2026-12-23): the permission and the starting role "Delivery boy". */
    public function up(): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        PosAccess::install();
    }

    /** The role and its people stay: deleting them would lock the delivery boys out without a word. */
    public function down(): void {}
};
