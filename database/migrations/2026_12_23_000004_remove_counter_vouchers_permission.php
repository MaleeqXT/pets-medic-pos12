<?php

use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    /** The Vouchers page was taken off the counter (owner, 2026-12-23), so nobody needs its permission. */
    public function up(): void
    {
        Permission::where('name', 'counter.vouchers')->delete();
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        Permission::findOrCreate('counter.vouchers', 'web');
    }
};
