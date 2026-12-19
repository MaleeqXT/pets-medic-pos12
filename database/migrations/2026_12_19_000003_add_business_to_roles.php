<?php

use App\Support\PosAccess;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** Each role works for one business (only Admin sees both). The roles so far were the clinics'. */
    public function up(): void
    {
        Schema::table('roles', function (Blueprint $table): void {
            $table->string('business', 20)->nullable();
        });
        DB::table('roles')->where('name', '<>', PosAccess::ADMIN)->update(['business' => 'pets_medic']);
        foreach (PosAccess::catalog()['defaultRoles'] as $name => $start) {
            DB::table('roles')->where('name', $name)->update(['business' => $start['business']]);
        }
        PosAccess::install(); // adds the starting roles of Khosa Traders
    }

    public function down(): void
    {
        Schema::table('roles', function (Blueprint $table): void {
            $table->dropColumn('business');
        });
    }
};
