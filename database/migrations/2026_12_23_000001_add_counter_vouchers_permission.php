<?php

use App\Support\PosAccess;
use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    /** Vouchers on the Pets Medic counter: the admin ticks it for a role in Users & roles. */
    public function up(): void
    {
        // an old cached list would make it create permissions that are already there
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        PosAccess::install();
    }

    public function down(): void
    {
        Permission::where('name', 'counter.vouchers')->delete();
    }
};
