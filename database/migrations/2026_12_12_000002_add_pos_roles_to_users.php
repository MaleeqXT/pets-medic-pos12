<?php

use App\Models\User;
use App\Support\PosAccess;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table): void {
            $table->boolean('active')->default(true);
            $table->uuid('pos_key')->nullable()->unique();
        });

        PosAccess::install();

        // Logins made before roles existed: POS user 2 is the owner, everyone else starts at the
        // smallest role and the admin can raise it.
        foreach (User::query()->orderBy('id')->get() as $user) {
            $user->forceFill(['pos_key' => (string) Str::uuid()])->save();
            $user->syncRoles([$user->pos_user_id === 2 ? PosAccess::ADMIN : 'Cashier']);
        }
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table): void {
            $table->dropUnique(['pos_key']);
            $table->dropColumn(['active', 'pos_key']);
        });
    }
};
