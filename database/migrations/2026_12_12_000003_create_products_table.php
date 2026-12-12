<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** A copy of each branch PC's product list. The POS keeps the original and fills this table. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('products', function (Blueprint $table): void {
            $table->unsignedBigInteger('branch_id');
            $table->unsignedBigInteger('id');
            $table->string('code', 191)->index();
            $table->text('name');
            $table->text('urdu_name')->nullable();
            $table->text('company')->nullable();
            $table->text('category')->nullable();
            $table->string('unit', 191);
            $table->double('cost')->default(0);
            $table->double('sale_price')->default(0);
            $table->double('trade_price')->default(0);
            $table->double('low_alert')->nullable();
            $table->boolean('is_service')->default(false);
            $table->string('business', 24)->index();
            $table->boolean('active')->default(true);
            $table->primary(['branch_id', 'id']); // every PC numbers its own products
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('products');
    }
};
