<?php

namespace Tests\Feature;

use App\Mcp\Servers\PosServer;
use App\Mcp\Tools\AccountLedger;
use App\Mcp\Tools\Balances;
use App\Mcp\Tools\FindAccounts;
use App\Mcp\Tools\SalesSummary;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

/**
 * Shared hosting (owner, 2026-12-22): the site receives each branch's books over online sync
 * (/v1/push, same protocol as server/sync-server.js) and Claude reads them through the connector.
 */
class HostedSyncTest extends TestCase
{
    use RefreshDatabase;

    private string $dir;

    private const SCHEMA = [
        'CREATE TABLE branches (id INTEGER PRIMARY KEY, name TEXT, code TEXT, business TEXT)',
        'CREATE TABLE parties (id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT, phone TEXT, business TEXT, active INTEGER DEFAULT 1, address TEXT, farm_name TEXT, whatsapp TEXT, credit_limit REAL)',
        'CREATE TABLE ledger (id INTEGER PRIMARY KEY, datetime TEXT, business TEXT, account TEXT, party_id INTEGER, debit REAL DEFAULT 0, credit REAL DEFAULT 0, ref_table TEXT, ref_id INTEGER, note TEXT, reversed_of INTEGER)',
        'CREATE TABLE sales (id INTEGER PRIMARY KEY, datetime TEXT, business TEXT, customer_id INTEGER, payment_method TEXT, total REAL, paid REAL, reversed_of INTEGER)',
        'CREATE TABLE sale_lines (id INTEGER PRIMARY KEY, sale_id INTEGER, product_id INTEGER, qty REAL, unit_price REAL, line_total REAL)',
        'CREATE TABLE products (id INTEGER PRIMARY KEY, code TEXT, name TEXT, business TEXT)',
        'CREATE TABLE payments (id INTEGER PRIMARY KEY, datetime TEXT, business TEXT, party_id INTEGER, direction TEXT, amount REAL, discount REAL, payment_method TEXT, bank_ref TEXT, note TEXT, reversed_of INTEGER)',
        'CREATE UNIQUE INDEX products_code ON products (code)',
    ];

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().DIRECTORY_SEPARATOR.'pm-hosted-'.bin2hex(random_bytes(4));
        config(['pos.branch_store' => $this->dir]);
        foreach (['ST' => 'st-key', 'KT' => 'kt-key'] as $code => $key) {
            DB::table('sync_branches')->insert(['code' => $code, 'key_hash' => hash('sha256', $key)]);
        }
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->dir);
        parent::tearDown();
    }

    private function push(string $key, array $body, bool $gzip = true)
    {
        $json = json_encode($body);

        return $this->call('POST', '/v1/push', [], [], [], [
            'HTTP_AUTHORIZATION' => 'Bearer '.$key,
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
            ...($gzip ? ['HTTP_CONTENT_ENCODING' => 'gzip'] : []),
        ], $gzip ? gzencode($json) : $json);
    }

    private function schema(): array
    {
        return array_map(fn (string $sql): array => [
            'type' => str_contains($sql, 'INDEX') ? 'index' : 'table',
            'name' => preg_match('/(?:TABLE|INDEX) (\w+)/', $sql, $m) ? $m[1] : '',
            'sql' => $sql,
        ], self::SCHEMA);
    }

    /** ST: a credit sale of 1000 to Ali, 400 paid back. KT: a credit sale of 2000 to its own farm. */
    private function sendBoth(): void
    {
        $this->push('st-key', ['code' => 'ST', 'epoch' => 0, 'schemaSig' => 'sig1', 'schemaVersion' => 19, 'reset' => true, 'schema' => $this->schema(), 'info' => ['app' => 't'], 'rows' => [
            ['branches', 1, ['id' => 1, 'name' => 'Satellite Town', 'code' => 'ST', 'business' => 'pets_medic']],
            ['parties', 1, ['id' => 1, 'name' => 'Ali Farm', 'type' => 'customer', 'business' => 'pets_medic', 'active' => 1]],
            ['products', 1, ['id' => 1, 'code' => 'F1', 'name' => 'Cat food', 'business' => 'pets_medic']],
            ['sales', 1, ['id' => 1, 'datetime' => '2026-12-20 09:00:00', 'business' => 'pets_medic', 'customer_id' => 1, 'payment_method' => 'Credit', 'total' => 1000, 'paid' => 0]],
            ['sale_lines', 1, ['id' => 1, 'sale_id' => 1, 'product_id' => 1, 'qty' => 1, 'unit_price' => 1000, 'line_total' => 1000]],
            ['ledger', 1, ['id' => 1, 'datetime' => '2026-12-20 09:00:00', 'business' => 'pets_medic', 'account' => 'ar', 'party_id' => 1, 'debit' => 1000, 'ref_table' => 'sales', 'ref_id' => 1]],
            ['ledger', 2, ['id' => 2, 'datetime' => '2026-12-20 09:00:00', 'business' => 'pets_medic', 'account' => 'revenue:retail', 'credit' => 1000, 'ref_table' => 'sales', 'ref_id' => 1]],
        ]])->assertOk()->assertJson(['ok' => true, 'epoch' => 1]);
        $this->push('st-key', ['code' => 'ST', 'epoch' => 1, 'schemaSig' => 'sig1', 'rows' => [
            ['payments', 1, ['id' => 1, 'datetime' => '2026-12-20 10:00:00', 'business' => 'pets_medic', 'party_id' => 1, 'direction' => 'in', 'amount' => 400, 'payment_method' => 'Cash']],
            ['ledger', 3, ['id' => 3, 'datetime' => '2026-12-20 10:00:00', 'business' => 'pets_medic', 'account' => 'money:Cash', 'debit' => 400, 'ref_table' => 'payments', 'ref_id' => 1]],
            ['ledger', 4, ['id' => 4, 'datetime' => '2026-12-20 10:00:00', 'business' => 'pets_medic', 'account' => 'ar', 'party_id' => 1, 'credit' => 400, 'ref_table' => 'payments', 'ref_id' => 1]],
        ]])->assertOk()->assertJson(['received' => 3]);
        $this->push('kt-key', ['code' => 'KT', 'epoch' => 0, 'schemaSig' => 'sig1', 'reset' => true, 'schema' => $this->schema(), 'rows' => [
            ['parties', 1, ['id' => 1, 'name' => 'KT Farm', 'type' => 'customer', 'business' => 'khosa_traders', 'active' => 1]],
            ['ledger', 1, ['id' => 1, 'datetime' => '2026-12-20 12:00:00', 'business' => 'khosa_traders', 'account' => 'ar', 'party_id' => 1, 'debit' => 2000, 'ref_table' => 'sales', 'ref_id' => 1]],
        ]], false)->assertOk();
    }

    public function test_branches_send_their_books_with_their_own_key(): void
    {
        $this->push('wrong', ['code' => 'ST'])->assertUnauthorized();
        $this->push('kt-key', ['code' => 'ST', 'rows' => []])->assertForbidden();
        // first contact without the schema: the PC is told to start over
        $this->push('st-key', ['code' => 'ST', 'epoch' => 0, 'schemaSig' => 'sig1', 'rows' => []])->assertOk()->assertJson(['reset' => true]);
        $this->sendBoth();
        $this->assertSame(1, DB::table('sync_branches')->where('code', 'ST')->value('epoch'));
        $this->assertSame(10, (int) DB::table('sync_branches')->where('code', 'ST')->value('rows'));

        // an older epoch (the PC restored a backup) or a changed app version: start over
        $this->push('st-key', ['code' => 'ST', 'epoch' => 0, 'schemaSig' => 'sig1', 'rows' => []])->assertJson(['reset' => true]);
        $this->push('st-key', ['code' => 'ST', 'epoch' => 1, 'schemaSig' => 'sig2', 'rows' => []])->assertJson(['reset' => true]);
        // a deleted editable row travels as null; a bad table name is refused and nothing is kept
        $this->push('st-key', ['code' => 'ST', 'epoch' => 1, 'schemaSig' => 'sig1', 'rows' => [['products', 1, null]]])->assertOk();
        $this->push('st-key', ['code' => 'ST', 'epoch' => 1, 'schemaSig' => 'sig1', 'rows' => [
            ['parties', 2, ['id' => 2, 'name' => 'Kept?', 'business' => 'pets_medic']],
            ['x; DROP TABLE ledger', 1, ['id' => 1]],
        ]])->assertStatus(400);

        $db = new \PDO('sqlite:'.$this->dir.'/ST.sqlite');
        $this->assertSame(600.0, (float) $db->query("SELECT SUM(debit - credit) FROM ledger WHERE account = 'ar'")->fetchColumn());
        $this->assertSame(0, (int) $db->query('SELECT COUNT(*) FROM products')->fetchColumn());
        $this->assertSame(1, (int) $db->query('SELECT COUNT(*) FROM parties')->fetchColumn());
        $this->assertSame(19, (int) $db->query('PRAGMA user_version')->fetchColumn());
    }

    public function test_claude_reads_only_what_the_account_may_see(): void
    {
        $this->sendBoth();
        $admin = User::factory()->create(['username' => 'owner1']);
        $admin->assignRole('Admin');

        PosServer::actingAs($admin)->tool(FindAccounts::class, ['search' => 'farm'])
            ->assertOk()->assertSee(['Ali Farm', 'KT Farm']);
        PosServer::actingAs($admin)->tool(AccountLedger::class, ['branch' => 'ST', 'account_id' => 1])
            ->assertOk()->assertSee(['"closing_balance":600', 'Cat food [F1] (1 x 1000)', '"credit":400', 'Received 400 by Cash']);
        PosServer::actingAs($admin)->tool(Balances::class, ['side' => 'customers'])
            ->assertOk()->assertSee('"total_owing":2600');
        PosServer::actingAs($admin)->tool(SalesSummary::class, ['from' => '2026-12-01', 'to' => '2026-12-31'])
            ->assertOk()->assertSee('"total_sale":1000');

        // a Pets Medic manager who may see Satellite Town only
        $manager = User::factory()->create(['username' => 'stman', 'branches' => ['ST']]);
        $manager->assignRole(Role::query()->where('name', 'Manager')->firstOrFail());
        PosServer::actingAs($manager)->tool(FindAccounts::class, ['search' => 'farm'])
            ->assertOk()->assertSee('Ali Farm')->assertDontSee('KT Farm');
        PosServer::actingAs($manager)->tool(AccountLedger::class, ['branch' => 'KT', 'account_id' => 1])
            ->assertHasErrors();
        PosServer::actingAs($manager)->tool(Balances::class, ['side' => 'customers', 'business' => 'khosa_traders'])
            ->assertHasErrors(['works for The Pets Medic only']);

        // a cashier has no admin pages, so Claude gets nothing
        $cashier = User::factory()->create(['username' => 'cash1', 'branches' => ['*']]);
        $cashier->assignRole(Role::query()->where('name', 'Cashier')->firstOrFail());
        PosServer::actingAs($cashier)->tool(Balances::class, ['side' => 'customers'])->assertHasErrors();

        // switched off: refused at once
        $admin->update(['active' => false]);
        PosServer::actingAs($admin->fresh())->tool(Balances::class, ['side' => 'customers'])->assertHasErrors(['switched off']);
    }

    public function test_the_connector_needs_a_claude_sign_in(): void
    {
        $this->postJson('/mcp', ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/list'])
            ->assertUnauthorized()->assertHeader('WWW-Authenticate');
        // only Claude's own address may receive a sign-in code
        $this->postJson('/oauth/register', ['client_name' => 'x', 'redirect_uris' => ['https://evil.example/cb'], 'token_endpoint_auth_method' => 'none'])
            ->assertStatus(400);
        $this->postJson('/oauth/register', ['client_name' => 'Claude', 'redirect_uris' => ['https://claude.ai/api/mcp/auth_callback'], 'token_endpoint_auth_method' => 'none'])
            ->assertSuccessful();
    }
}
