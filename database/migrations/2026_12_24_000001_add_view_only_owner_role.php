<?php

use App\Support\PosAccess;
use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    /** The starting role "Owner (view only)" (owner, 2026-12-24): sees both businesses, changes nothing. */
    public function up(): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        PosAccess::install();
    }

    /** The role and its people stay: deleting them would lock them out without a word. */
    public function down(): void {}
};
