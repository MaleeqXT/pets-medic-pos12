<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PDO;
use Tests\TestCase;

class ProductSyncTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_products_table_follows_the_pos_books(): void
    {
        $file = tempnam(sys_get_temp_dir(), 'pos');
        $pos = new PDO("sqlite:{$file}");
        $pos->exec("CREATE TABLE settings (key TEXT, value TEXT);
            INSERT INTO settings VALUES ('current_branch_id', '2');
            CREATE TABLE products (id INTEGER PRIMARY KEY, code TEXT, name TEXT, urdu_name TEXT, company TEXT, category TEXT,
                unit TEXT, cost REAL, sale_price REAL, trade_price REAL, low_alert REAL, is_service INTEGER, business TEXT, active INTEGER, extra TEXT);
            INSERT INTO products VALUES (1, 'A1', 'Dog food', NULL, NULL, NULL, 'PCS', 80, 100, 0, NULL, 0, 'pets_medic', 1, '{\"size\":\"Small\"}'),
                (2, 'A2', 'Cat food', NULL, NULL, NULL, 'KG', 0, 650.5, 0, NULL, 0, 'pets_medic', 1, '{}')");
        config(['pos.branch_token' => 'test-token', 'database.connections.pos_sqlite.database' => $file]);
        $other = ['branch_id' => 1, 'id' => 9, 'code' => 'Z', 'name' => 'Other branch', 'unit' => 'PCS', 'business' => 'pets_medic'];
        DB::table('products')->insert($other);

        $this->postJson('/api/products/sync')->assertUnauthorized();
        $this->withToken('test-token')->postJson('/api/products/sync')->assertOk()->assertJsonPath('saved', 2);
        $this->assertDatabaseHas('products', ['branch_id' => 2, 'id' => 2, 'name' => 'Cat food', 'sale_price' => 650.5]);

        $this->assertSame(['size' => 'Small'], json_decode(DB::table('products')->where('code', 'A1')->value('extra'), true));

        // the supplier (books v23): copied once the books have the column
        $pos->exec("ALTER TABLE products ADD COLUMN supplier TEXT; UPDATE products SET supplier = 'Good Traders' WHERE id = 1");
        $pos->exec("UPDATE products SET sale_price = 120, active = 0 WHERE id = 1; DELETE FROM products WHERE id = 2");
        $this->withToken('test-token')->postJson('/api/products/sync')->assertOk();
        $this->assertDatabaseHas('products', ['branch_id' => 2, 'id' => 1, 'sale_price' => 120, 'active' => 0, 'supplier' => 'Good Traders']);
        $this->assertDatabaseMissing('products', ['branch_id' => 2, 'id' => 2]);
        $this->assertDatabaseHas('products', $other); // another branch's list is left alone

        DB::purge('pos_sqlite');
        unset($pos);
        @unlink($file);
    }
}
