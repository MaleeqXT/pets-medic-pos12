<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;
use PDO;
use Tests\TestCase;

class BooksSyncTest extends TestCase
{
    use RefreshDatabase;

    private string $dir;

    private PDO $pos;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().DIRECTORY_SEPARATOR.'pm-web-demo-'.bin2hex(random_bytes(4));
        mkdir($this->dir);
        $this->pos = new PDO("sqlite:{$this->dir}/petsmedic.sqlite");
        $this->pos->exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
            INSERT INTO settings VALUES ('current_branch_id', '2');
            CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT);
            CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, pin_hash TEXT);
            INSERT INTO users VALUES (1, 'Owner', 'secret-hash');
            CREATE TABLE parties (id INTEGER PRIMARY KEY, name TEXT NOT NULL, credit_limit REAL);
            INSERT INTO parties VALUES (1, 'Ali', NULL), (2, 'Sara', 500.5);
            CREATE TABLE ledger (id INTEGER PRIMARY KEY, debit REAL, note TEXT);
            CREATE TRIGGER ledger_no_update BEFORE UPDATE ON ledger
                BEGIN SELECT RAISE(ABORT, 'append-only'); END;
            INSERT INTO ledger VALUES (1, 100, 'one'), (2, 200, 'two')");
        config(['pos.branch_token' => 'test-token', 'database.connections.pos_sqlite.database' => "{$this->dir}/petsmedic.sqlite"]);
    }

    protected function tearDown(): void
    {
        DB::purge('pos_sqlite');
        DB::purge('pos_practice');
        unset($this->pos);
        File::deleteDirectory($this->dir);
        parent::tearDown();
    }

    private function copy(array $data = [])
    {
        return $this->withToken('test-token')->postJson('/api/books/sync', $data);
    }

    public function test_every_table_follows_the_books(): void
    {
        $this->postJson('/api/books/sync')->assertUnauthorized();
        $this->copy(['full' => true])->assertOk()->assertJsonPath('saved.parties', 2)->assertJsonPath('saved.ledger', 2);
        $this->assertDatabaseHas('parties', ['pc_branch' => 2, 'id' => 2, 'name' => 'Sara', 'credit_limit' => 500.5]);
        $this->assertDatabaseHas('pos_users', ['id' => 1, 'name' => 'Owner']);
        $this->assertFalse(Schema::hasColumn('pos_users', 'pin_hash'));
        $this->assertDatabaseCount('users', 0); // the sign-in table is not touched
        $this->assertFalse(Schema::hasColumn('products', 'pc_branch')); // ProductController's table

        DB::table('parties')->insert(['pc_branch' => 1, 'id' => 1, 'name' => 'Other branch']);
        $this->pos->exec("UPDATE parties SET name = 'Ali Raza' WHERE id = 1; DELETE FROM parties WHERE id = 2;
            INSERT INTO ledger VALUES (3, 300, 'three');
            ALTER TABLE parties ADD COLUMN email TEXT; UPDATE parties SET email = 'a@b.test';
            CREATE TABLE vets (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO vets VALUES (1, 'Dr Khan')");
        $this->copy()->assertOk();
        $this->assertDatabaseHas('parties', ['pc_branch' => 2, 'id' => 1, 'name' => 'Ali Raza', 'email' => 'a@b.test']);
        $this->assertDatabaseMissing('parties', ['pc_branch' => 2, 'id' => 2]);
        $this->assertDatabaseHas('parties', ['pc_branch' => 1, 'name' => 'Other branch']);
        $this->assertDatabaseHas('ledger', ['id' => 3, 'note' => 'three']);
        $this->assertDatabaseHas('vets', ['name' => 'Dr Khan']); // a table added later appears by itself
    }

    public function test_an_older_backup_put_back_is_followed(): void
    {
        $this->copy(['full' => true])->assertOk();
        $this->pos->exec('DELETE FROM ledger WHERE id = 2');
        $this->copy()->assertOk();
        $this->assertDatabaseMissing('ledger', ['id' => 2]);

        // same number of rows, other contents: the full copy at every start finds it
        $this->pos->exec("DELETE FROM ledger; INSERT INTO ledger VALUES (1, 999, 'other')");
        $this->copy(['full' => true])->assertOk();
        $this->assertDatabaseHas('ledger', ['id' => 1, 'debit' => 999, 'note' => 'other']);
    }

    /** The compare at every start writes only what differs, so signing in does not wait for it. */
    public function test_rows_that_are_the_same_are_not_written_again(): void
    {
        $this->pos->exec("CREATE TABLE visits (doctor TEXT, day TEXT, fee REAL, PRIMARY KEY (doctor, day));
            INSERT INTO visits VALUES ('Khan', '1', 5), ('Khan', '2', 6.25), ('Ali', '1', 0)");
        $this->copy(['full' => true])->assertOk();
        $written = [];
        DB::listen(function ($query) use (&$written): void {
            if (preg_match('/^insert into .(parties|ledger|visits|pos_users|settings)/i', $query->sql, $m)) {
                $written[] = $m[1];
            }
        });
        $this->copy(['full' => true])->assertOk()->assertJsonPath('saved.visits', 3);
        $this->assertSame([], $written);

        // changed by hand in phpMyAdmin (letters, an amount, a missing row): put right again
        DB::table('parties')->where('id', 1)->update(['name' => 'ALI']);
        DB::table('ledger')->where('id', 2)->update(['debit' => 200.01]);
        DB::table('visits')->where(['doctor' => 'Khan', 'day' => '2'])->delete();
        $this->copy(['full' => true])->assertOk();
        $this->assertDatabaseHas('parties', ['id' => 1, 'name' => 'Ali']);
        $this->assertDatabaseHas('ledger', ['id' => 2, 'debit' => 200]);
        $this->assertDatabaseHas('visits', ['doctor' => 'Khan', 'day' => '2', 'fee' => 6.25]);
        $this->assertSame(['ledger', 'parties', 'visits'], $written);
    }

    public function test_practice_books_go_to_their_own_database(): void
    {
        config(['database.connections.pos_practice' => ['driver' => 'sqlite', 'database' => ':memory:', 'prefix' => '']]);
        $this->copy(['practice' => "{$this->dir}/petsmedic.sqlite"])->assertOk();
        $this->assertSame(2, DB::connection('pos_practice')->table('parties')->count());
        $this->assertTrue(DB::connection('pos_practice')->getSchemaBuilder()->hasTable('products'));
        $this->assertFalse(Schema::hasTable('parties'));

        $this->copy(['practice' => base_path('.env')])->assertStatus(422);
        $this->copy(['practice' => "{$this->dir}/nothing.sqlite"])->assertStatus(422);
    }

    /** The online head office copies each branch it received, under that branch's own number. */
    public function test_the_head_office_copies_every_branch_it_received(): void
    {
        mkdir("{$this->dir}/branches");
        $copy = new PDO("sqlite:{$this->dir}/branches/BH.sqlite");
        $copy->exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
            INSERT INTO settings VALUES ('current_branch_id', '3');
            CREATE TABLE parties (id INTEGER PRIMARY KEY, name TEXT NOT NULL, credit_limit REAL);
            INSERT INTO parties VALUES (1, 'Bhalwal customer', NULL)");
        unset($copy);

        $this->copy(['full' => true, 'branch' => 'bh'])->assertOk()->assertJsonPath('saved.parties', 1);
        $this->assertDatabaseHas('parties', ['pc_branch' => 3, 'id' => 1, 'name' => 'Bhalwal customer']);
        $this->assertDatabaseMissing('parties', ['pc_branch' => 2]); // the head office's own books untouched

        // only a branch code, only a copy in that folder
        $this->copy(['branch' => 'QR'])->assertStatus(422);
        $this->copy(['branch' => '../petsmedic'])->assertStatus(422);
    }
}
