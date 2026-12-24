<?php

use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

/** "Change this PC's branch or company" is a permission of its own (owner, 2026-12-24). */
return new class extends Migration
{
    public function up(): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        Permission::findOrCreate('admin.pcbranch', 'web'); // Admin has every permission by itself
    }

    public function down(): void
    {
        Permission::where('name', 'admin.pcbranch')->delete();
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }
};
