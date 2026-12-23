<?php

namespace Tests\Feature;

use App\Jobs\SendWhatsappReminder;
use App\Models\Role;
use App\Models\User;
use App\Models\WhatsappReminderLog;
use App\Models\WhatsappSetting;
use App\Services\WhatsApp\MessageTemplate;
use App\Services\WhatsApp\PhoneNumber;
use App\Services\WhatsApp\ReminderService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use PDO;
use Tests\TestCase;

/** The WhatsApp autobot. No test ever reaches WhatsApp: every address that is not faked is refused. */
class WhatsappReminderTest extends TestCase
{
    use RefreshDatabase;

    private const AT = '/pos/whatsapp/pets_medic';

    private string $dir;

    private PDO $pos;

    protected function setUp(): void
    {
        parent::setUp();
        Http::preventStrayRequests();
        $this->dir = sys_get_temp_dir().DIRECTORY_SEPARATOR.'pm-wa-'.bin2hex(random_bytes(4));
        mkdir($this->dir.'/branches', recursive: true);
        $this->pos = $this->book('petsmedic.sqlite', 4);
        $st = $this->book('branches/ST.sqlite', 1);
        $this->customer($this->pos, 1, 'Ali Khan', '0300-1234567', 'pets_medic');
        $this->owe($this->pos, 1, '2026-11-10 10:00:00', 10000);
        $this->owe($this->pos, 1, '2026-12-05 10:00:00', 5000);
        $this->pay($this->pos, 1, '2026-12-08 10:00:00', 3000);
        $this->customer($this->pos, 2, 'Paid Up', '03001234568', 'pets_medic');
        $this->owe($this->pos, 2, '2026-12-01 10:00:00', 700);
        $this->pay($this->pos, 2, '2026-12-02 10:00:00', 700);
        $this->customer($this->pos, 3, 'No Number', '920000000000', 'pets_medic');
        $this->owe($this->pos, 3, '2026-12-01 10:00:00', 900);
        $this->customer($this->pos, 4, 'Farm Shop', '03011111112', 'khosa_traders');
        $this->owe($this->pos, 4, '2026-12-01 10:00:00', 50000);
        // Satellite Town's customer, whose account was added on this PC too with the right number
        $this->customer($st, 7, 'Mdm Sania', '920000000000', 'pets_medic');
        $this->owe($st, 7, '2026-12-01 10:00:00', 64400);
        $this->customer($this->pos, 5, 'MDM  SANIA', '03219876543', 'pets_medic');
        config([
            'database.connections.pos_sqlite.database' => "{$this->dir}/petsmedic.sqlite",
            'whatsapp.accounts.pets_medic' => ['token' => 'secret-token', 'phone_number_id' => '111', 'business_account_id' => '222'],
            'whatsapp.accounts.khosa_traders' => ['token' => 'secret-token', 'phone_number_id' => '333', 'business_account_id' => '444'],
            'whatsapp.queue' => 'sync',
            'whatsapp.app_secret' => 'app-secret',
            'whatsapp.verify_token' => 'verify-me',
        ]);
        $this->travelTo(CarbonImmutable::parse('2026-12-31 12:00', 'Asia/Karachi'));
        touch("{$this->dir}/branches/ST.sqlite", now()->getTimestamp());
        foreach (['pets_medic', 'khosa_traders'] as $b) {
            WhatsappSetting::for($b)->update(['mode' => 'api', 'enabled' => true, 'template_name' => 'credit', 'template_message' => MessageTemplate::DEFAULT, 'template_status' => 'APPROVED']);
        }
    }

    protected function tearDown(): void
    {
        DB::purge('pos_sqlite');
        unset($this->pos);
        gc_collect_cycles();
        File::deleteDirectory($this->dir);
        parent::tearDown();
    }

    private function book(string $name, int $branch): PDO
    {
        $db = new PDO("sqlite:{$this->dir}/{$name}");
        $db->exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO settings VALUES ('current_branch_id', '{$branch}');
            CREATE TABLE branches (id INTEGER PRIMARY KEY, name TEXT, code TEXT); INSERT INTO branches VALUES (1, 'Satellite Town', 'ST'), (4, 'Khosa Traders', 'KT');
            CREATE TABLE parties (id INTEGER PRIMARY KEY, name TEXT, type TEXT, phone TEXT, whatsapp TEXT, business TEXT);
            CREATE TABLE ledger (id INTEGER PRIMARY KEY, datetime TEXT, account TEXT, debit REAL DEFAULT 0, credit REAL DEFAULT 0, ref_table TEXT, party_id INTEGER)");

        return $db;
    }

    private function customer(PDO $db, int $id, string $name, string $phone, string $business): void
    {
        $db->prepare("INSERT INTO parties VALUES (?, ?, 'customer', ?, NULL, ?)")->execute([$id, $name, $phone, $business]);
    }

    private function owe(PDO $db, int $id, string $at, float $rs): void
    {
        $db->prepare("INSERT INTO ledger (datetime, account, debit, ref_table, party_id) VALUES (?, 'ar', ?, 'sales', ?)")->execute([$at, $rs, $id]);
    }

    private function pay(PDO $db, int $id, string $at, float $rs): void
    {
        $db->prepare("INSERT INTO ledger (datetime, account, credit, ref_table, party_id) VALUES (?, 'ar', ?, 'payments', ?)")->execute([$at, $rs, $id]);
    }

    private function boss(): User
    {
        return User::query()->where('username', 'boss')->first() ?? User::factory()->create(['username' => 'boss'])->assignRole('Admin');
    }

    private function agree(array $customers, string $at = self::AT): void
    {
        $this->actingAs($this->boss())->postJson("{$at}/consent", ['consent' => true, 'customers' => array_map(fn ($c) => ['branch' => $c[0], 'party_id' => $c[1]], $customers)])->assertOk();
    }

    /** Meta accepts everything, each with its own number. */
    private function metaAccepts(): void
    {
        $n = 0;
        Http::fake(['graph.facebook.com/*/messages' => function () use (&$n) {
            return Http::response(['messages' => [['id' => 'wamid.'.(++$n)]]]);
        }]);
    }

    private function send(int $id = 1, string $branch = 'KT')
    {
        return $this->actingAs($this->boss())->postJson(self::AT.'/send', ['customers' => [['branch' => $branch, 'party_id' => $id]]]);
    }

    public function test_the_automatic_day_reaches_exactly_who_owes_once(): void
    {
        $this->metaAccepts();
        // 1 owes, 2 owes nothing, 3 has no number, Sania's debt is in Satellite Town's books
        $this->agree([['KT', 1], ['KT', 2], ['KT', 3], ['ST', 7]]);
        $this->artisan('whatsapp:reminders')->assertSuccessful();
        $this->artisan('whatsapp:reminders')->assertSuccessful(); // twice in the same period
        WhatsappSetting::for('pets_medic')->update(['done_key' => null]);
        $this->artisan('whatsapp:reminders')->assertSuccessful();

        $this->assertSame(['923001234567', '923219876543'], WhatsappReminderLog::query()->orderBy('phone_number')->pluck('phone_number')->all());
        Http::assertSentCount(2);
        Http::assertSent(function ($r): bool {
            $values = array_column($r['template']['components'][0]['parameters'], 'text');

            return $r['to'] === '923001234567' && $r->url() === 'https://graph.facebook.com/v27.0/111/messages' && $r->hasHeader('Authorization', 'Bearer secret-token')
                && $values === ['Ali Khan', 'The Pets Medic', '10,000', '5,000', '3,000', '12,000'];
        });
        $this->assertDatabaseHas('whatsapp_reminder_logs', ['customer_id' => 1, 'billing_period' => '2026-12', 'status' => 'sent', 'message_type' => 'automatic', 'outstanding_balance' => 12000, 'previous_balance' => 10000]);
        $this->assertDatabaseHas('whatsapp_reminder_logs', ['customer_name' => 'Mdm Sania', 'branch_code' => 'ST', 'outstanding_balance' => 64400]);
    }

    public function test_without_consent_nothing_goes(): void
    {
        $this->metaAccepts();
        $this->artisan('whatsapp:reminders');
        $this->send()->assertUnprocessable()->assertJsonPath('message', 'Ali Khan: The customer has not agreed to messages.');
        Http::assertNothingSent();
        $this->assertDatabaseCount('whatsapp_reminder_logs', 0);
    }

    public function test_each_business_has_its_own_customers_and_people(): void
    {
        $this->metaAccepts();
        $this->agree([['KT', 4]]); // a Khosa Traders customer named on the Pets Medic panel: not found there
        $this->assertDatabaseCount('whatsapp_contacts', 0);
        $this->agree([['KT', 4]], '/pos/whatsapp/khosa_traders');
        $this->artisan('whatsapp:reminders');
        $this->assertSame(['khosa_traders'], WhatsappReminderLog::query()->pluck('business')->all());
        Http::assertSent(fn ($r): bool => str_contains($r->url(), '/333/') && $r['template']['components'][0]['parameters'][1]['text'] === 'Khosa Traders');

        $names = fn (string $at): array => array_column($this->getJson($at)->assertOk()->json('customers'), 'name');
        $this->assertSame(['Farm Shop'], $names('/pos/whatsapp/khosa_traders'));
        $this->assertNotContains('Farm Shop', $names(self::AT));
        $kt = Role::create(['name' => 'KT bot', 'guard_name' => 'web', 'business' => 'khosa_traders'])->syncPermissions(['admin.whatsapp']);
        $this->actingAs(User::factory()->create(['username' => 'kt'])->assignRole($kt));
        $this->getJson('/pos/whatsapp/khosa_traders')->assertOk();
        $this->getJson(self::AT)->assertForbidden();
        $this->actingAs(User::factory()->create(['username' => 'till'])->assignRole('Cashier'))->getJson(self::AT)->assertForbidden();
    }

    public function test_the_balance_is_read_again_at_the_moment_of_sending(): void
    {
        $this->metaAccepts();
        Queue::fake();
        $this->agree([['KT', 1]]);
        $this->send()->assertOk()->assertJsonPath('queued', 1);
        $this->send()->assertUnprocessable(); // a second click while it waits
        $first = WhatsappReminderLog::query()->sole();
        $this->pay($this->pos, 1, '2026-12-31 11:00:00', 4000); // part payment
        (new SendWhatsappReminder($first->id))->handle();
        (new SendWhatsappReminder($first->id))->handle(); // the same job twice
        $this->assertSame(8000.0, $first->refresh()->outstanding_balance);
        Http::assertSentCount(1);

        $this->travel(11)->minutes();
        $this->send()->assertOk();
        $this->pay($this->pos, 1, '2026-12-31 12:05:00', 8000); // paid in full
        $second = WhatsappReminderLog::query()->latest('id')->first();
        (new SendWhatsappReminder($second->id))->handle();
        $this->assertSame('skipped', $second->refresh()->status);
        Http::assertSentCount(1);
        $this->send()->assertUnprocessable()->assertJsonPath('message', 'Ali Khan: Nothing is owed.');
    }

    public function test_a_payment_taken_on_this_pc_lowers_the_debt_in_the_other_books(): void
    {
        $this->pay($this->pos, 5, '2026-12-20 10:00:00', 14400);
        $rows = collect($this->actingAs($this->boss())->getJson(self::AT)->json('customers'))->where('balance', '>', 0);
        $this->assertEquals(50000, $rows->firstWhere('name', 'Mdm Sania')['balance']);
        $this->assertCount(1, $rows->filter(fn ($r) => stripos($r['name'], 'sania') !== false));
    }

    public function test_a_wrong_key_is_a_failure_and_its_text_never_shows_the_key(): void
    {
        Http::fake(['*' => Http::response(['error' => ['code' => 190, 'message' => 'Error validating access token']], 401)]);
        $this->agree([['KT', 1]]);
        $this->send()->assertOk();
        $log = WhatsappReminderLog::query()->sole();
        $this->assertSame(['failed', 1], [$log->status, $log->attempts]);
        $this->assertStringContainsString('WHATSAPP_ACCESS_TOKEN', $log->error_message);
        $this->assertStringNotContainsString('secret-token', $this->getJson(self::AT)->getContent());

        config(['whatsapp.accounts.pets_medic.token' => null]);
        $this->getJson(self::AT)->assertJsonPath('missing', ['WHATSAPP_ACCESS_TOKEN']);
        $this->send()->assertUnprocessable();
    }

    public function test_a_passing_error_is_tried_again_and_a_doubtful_one_is_not(): void
    {
        Http::fake(['*' => Http::sequence()
            ->push(['error' => ['code' => 130429, 'message' => 'Rate limit hit']], 429)
            ->push(['error' => ['code' => 131016]], 500)
            ->push(['messages' => [['id' => 'wamid.ok']]])]);
        Queue::fake();
        $this->agree([['KT', 1]]);
        $this->send();
        $id = WhatsappReminderLog::query()->sole()->id;
        $this->assertSame([60, 300, null], [ReminderService::deliver($id), ReminderService::deliver($id), ReminderService::deliver($id)]);
        $this->assertDatabaseHas('whatsapp_reminder_logs', ['id' => $id, 'status' => 'sent', 'attempts' => 3, 'whatsapp_message_id' => 'wamid.ok', 'error_message' => null]);
    }

    public function test_a_dropped_answer_is_not_sent_again_by_itself(): void
    {
        Http::fake(fn () => throw new ConnectionException('cURL error 28: Operation timed out after 8000 milliseconds'));
        $this->agree([['KT', 1]]);
        $this->send();
        $this->assertDatabaseHas('whatsapp_reminder_logs', ['status' => 'failed', 'attempts' => 1]);
        $this->assertStringContainsString('not known', WhatsappReminderLog::query()->sole()->error_message);
    }

    public function test_failed_ones_can_be_sent_again(): void
    {
        $down = true;
        Http::fake(function () use (&$down) {
            return $down ? Http::response(['error' => ['code' => 131026]], 400) : Http::response(['messages' => [['id' => 'wamid.9']]]);
        });
        $this->agree([['KT', 1]]);
        $this->artisan('whatsapp:reminders');
        $this->getJson(self::AT)->assertJsonPath('totals.failed', 1)->assertJsonPath('totals.sent', 0);
        $down = false;
        $this->postJson(self::AT.'/retry')->assertOk()->assertJsonPath('queued', 1);
        $this->getJson(self::AT)->assertJsonPath('totals.failed', 0)->assertJsonPath('totals.sent', 1);
        $this->postJson(self::AT.'/retry')->assertUnprocessable();
    }

    public function test_the_webhook_tells_what_arrived(): void
    {
        $this->get('/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42')->assertOk()->assertSee('42');
        $this->get('/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42')->assertForbidden();
        $this->metaAccepts();
        $this->agree([['KT', 1]]);
        $this->send();
        $news = function (string $status, ?string $key = 'app-secret'): int {
            $body = json_encode(['entry' => [['changes' => [['field' => 'messages', 'value' => ['statuses' => [['id' => 'wamid.1', 'status' => $status, 'timestamp' => '1798700000']]]]]]]]);

            return $this->call('POST', '/whatsapp/webhook', server: ['CONTENT_TYPE' => 'application/json', 'HTTP_X_HUB_SIGNATURE_256' => 'sha256='.hash_hmac('sha256', $body, $key)], content: $body)->status();
        };
        $this->assertSame(403, $news('delivered', 'someone-else'));
        $this->assertSame('sent', WhatsappReminderLog::query()->sole()->status);
        $this->assertSame(200, $news('read'));
        $news('delivered'); // late news
        $this->assertSame('read', WhatsappReminderLog::query()->sole()->status);
    }

    public function test_the_day_and_time(): void
    {
        $s = WhatsappSetting::for('pets_medic')->fill(['enabled_since' => null]);
        $at = fn (string $t): CarbonImmutable => CarbonImmutable::parse($t, 'Asia/Karachi');
        $due = fn (string $t): ?string => $s->due($at($t))?->format('Y-m-d H:i');
        $this->assertNull($due('2026-12-31 10:59'));
        $this->assertSame('2026-12-31 11:00', $due('2026-12-31 11:00'));
        $this->assertSame('2026-02-28 11:00', $due('2026-02-28 11:01')); // the last day, whatever its number
        $this->assertSame('2026-12-31 11:00', $due('2027-01-02 09:00')); // the PC was off
        $this->assertNull($due('2027-01-05 09:00'));
        $s->enabled_since = $at('2026-12-31 15:00'); // switched on after the time had passed
        $this->assertNull($due('2026-12-31 16:00'));
        $s->fill(['enabled_since' => null, 'frequency' => 'dates', 'dates' => ['2026-12-25 16:30', '2026-12-24 09:00']]);
        $this->assertSame('2026-12-24 09:00', $due('2026-12-25 16:29')); // each date has its own time
        $this->assertSame('2026-12-25 16:30', $due('2026-12-25 16:30'));
        $this->assertNull($due('2026-12-30 12:00'));
        $this->assertSame('2026-12-25 16:30', $s->next($at('2026-12-24 12:00'))->format('Y-m-d H:i'));
        $this->assertNull($s->next($at('2026-12-26 12:00')));
        $s->fill(['frequency' => 'weekly', 'weekday' => 5]);
        $this->assertSame('2027-01-01 11:00', $s->next($at('2026-12-31 12:00'))->format('Y-m-d H:i'));
    }

    public function test_old_branch_books_send_nothing_until_new_ones_come(): void
    {
        $this->metaAccepts();
        $this->agree([['ST', 7], ['KT', 1]]);
        touch("{$this->dir}/branches/ST.sqlite", now()->subDays(5)->getTimestamp());
        $this->artisan('whatsapp:reminders');
        $this->assertSame(['Ali Khan'], WhatsappReminderLog::query()->pluck('customer_name')->all());
        touch("{$this->dir}/branches/ST.sqlite", now()->getTimestamp());
        $this->artisan('whatsapp:reminders');
        $this->assertSame(['Ali Khan', 'Mdm Sania'], WhatsappReminderLog::query()->pluck('customer_name')->all());
    }

    public function test_settings_message_and_approval(): void
    {
        $this->actingAs($this->boss());
        $form = ['mode' => 'api', 'enabled' => true, 'frequency' => 'monthly', 'send_day' => 5, 'weekday' => 1, 'dates' => [], 'send_time' => '10:30', 'store_name' => 'The Pets Medic', 'country_code' => '92', 'language' => 'en', 'template_name' => 'credit', 'message' => 'Sir {name}, apka {balance} udhar hai, kindly pay kar dain.'];
        $this->putJson(self::AT.'/settings', $form)->assertOk()->assertJsonPath('next', '2027-01-05 10:30');
        $this->assertSame('APPROVED', WhatsappSetting::for('pets_medic')->template_status);
        foreach (['{name} owes {balance} rupees.', 'Pay {balance}', 'Dear {name}, pay soon.', 'Dear {who}, pay {balance} now.', 'Dear {name} {balance} is due.'] as $bad) {
            $this->putJson(self::AT.'/settings', ['message' => $bad] + $form)->assertUnprocessable();
        }
        $this->putJson(self::AT.'/settings', ['frequency' => 'dates'] + $form)->assertJsonPath('message', 'Choose at least one date.');
        $this->putJson(self::AT.'/settings', ['frequency' => 'dates', 'dates' => ['2027-01-09 17:45', '2027-01-08 09:15']] + $form)->assertOk()->assertJsonPath('next', '2027-01-08 09:15');

        Http::fake([
            '*/222/message_templates?*' => fn ($r) => Http::response(['data' => [['name' => WhatsappSetting::for('pets_medic')->template_name, 'language' => 'en', 'status' => 'APPROVED', 'components' => [['type' => 'BODY', 'text' => 'Sir {{1}}, apka {{2}} udhar hai, kindly pay kar dain.']]]]]),
            '*/222/message_templates' => Http::response(['id' => '1', 'status' => 'PENDING']),
            '*/111?*' => Http::response(['display_phone_number' => '+92 300 0000001', 'verified_name' => 'The Pets Medic']),
            '*/111/messages' => Http::response(['messages' => [['id' => 'wamid.t']]]),
        ]);
        $this->postJson(self::AT.'/template')->assertOk()->assertJsonPath('template_status', 'PENDING');
        Http::assertSent(fn ($r): bool => ($r['category'] ?? '') === 'UTILITY' && $r['components'][0]['example']['body_text'] === [['Ahmed Ali', '12,000']]);
        $this->agree([['KT', 1]]);
        $this->send()->assertJsonPath('message', 'The message is not approved by Meta yet.');
        $this->postJson(self::AT.'/check')->assertOk()->assertJsonPath('template_status', 'APPROVED')->assertJsonPath('name', 'The Pets Medic');
        $this->send()->assertOk();
        Http::assertSent(fn ($r): bool => array_column($r['template']['components'][0]['parameters'] ?? [], 'text') === ['Ali Khan', '12,000']);
        $this->postJson(self::AT.'/test', ['phone' => '12'])->assertUnprocessable();
        $this->postJson(self::AT.'/test', ['phone' => '0300 1112223'])->assertOk()->assertJsonPath('to', '923001112223');
    }

    public function test_the_free_way_costs_nothing_and_sends_nothing_by_itself(): void
    {
        Http::fake();
        $boss = $this->actingAs($this->boss());
        $this->assertSame('free', (new WhatsappSetting)->newQuery()->create(['business' => 'x', 'store_name' => 'x', 'message' => 'x'])->refresh()->mode); // the start
        WhatsappSetting::for('pets_medic')->update(['mode' => 'free', 'template_status' => null]);
        config(['whatsapp.accounts.pets_medic.token' => null]); // no keys needed
        $this->artisan('whatsapp:reminders')->assertSuccessful();
        $boss->getJson(self::AT)->assertJsonPath('not_ready', null)->assertJsonPath('due', '2026-12-31 11:00');
        $boss->getJson(self::AT.'/due')->assertOk()->assertJsonPath('left', 2); // Ali and Sania: owe and have a number
        $boss->postJson(self::AT.'/by-hand', ['customers' => [['branch' => 'KT', 'party_id' => 1]]])->assertOk();
        $boss->getJson(self::AT.'/due')->assertJsonPath('left', 1);
        $this->assertDatabaseHas('whatsapp_reminder_logs', ['customer_id' => 1, 'message_type' => 'free', 'status' => 'sent', 'outstanding_balance' => 12000]);
        $boss->postJson(self::AT.'/send', ['customers' => [['branch' => 'KT', 'party_id' => 1]]])->assertUnprocessable();
        // its own words may end with the amount: Meta's rules do not count here
        $form = ['mode' => 'free', 'enabled' => true, 'frequency' => 'monthly', 'send_day' => 5, 'weekday' => 1, 'dates' => [], 'send_time' => '10:30', 'store_name' => 'PM', 'country_code' => '92', 'language' => 'en', 'message' => '{name} sir, udhar Rs {balance}'];
        $boss->putJson(self::AT.'/settings', $form)->assertOk();
        $boss->getJson(self::AT.'/due')->assertJsonPath('left', 0); // the new day is still to come
        Http::assertNothingSent();
    }

    public function test_phone_numbers(): void
    {
        foreach (['0300-1234567' => '923001234567', '+92 300 1234567' => '923001234567', '3001234567' => '923001234567', '00923001234567' => '923001234567',
            '920000000000' => null, '921111111111' => null, '' => null, '0483211234' => null, '447700900123' => '447700900123'] as $raw => $want) {
            $this->assertSame($want, PhoneNumber::normalize((string) $raw), "number {$raw}");
        }
    }

    public function test_the_books_are_never_changed(): void
    {
        $this->metaAccepts();
        $before = [hash_file('sha256', "{$this->dir}/petsmedic.sqlite"), hash_file('sha256', "{$this->dir}/branches/ST.sqlite")];
        $this->agree([['KT', 1], ['ST', 7]]);
        $this->artisan('whatsapp:reminders');
        $this->assertDatabaseCount('whatsapp_reminder_logs', 2);
        $this->assertSame($before, [hash_file('sha256', "{$this->dir}/petsmedic.sqlite"), hash_file('sha256', "{$this->dir}/branches/ST.sqlite")]);
    }
}
