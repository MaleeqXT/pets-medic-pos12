<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class SyncKey extends Command
{
    protected $signature = 'pos:sync-key {code : Branch code, e.g. ST, QR, BH, KT} {--list : Show the branches and when each last sent}';

    protected $description = 'Make (or replace) the online sync key of one branch PC; the key is shown once';

    public function handle(): int
    {
        if ($this->option('list')) {
            $this->table(['Branch', 'Last sent', 'Rows'], DB::table('sync_branches')->orderBy('code')->get()
                ->map(fn ($b) => [$b->code, $b->last_seen ?? 'never', $b->rows])->all());

            return self::SUCCESS;
        }
        $code = strtoupper(trim((string) $this->argument('code')));
        if (preg_match('/\A[A-Z0-9-]{1,12}\z/', $code) !== 1) {
            $this->error('Use a branch code such as ST, QR, BH or KT.');

            return self::FAILURE;
        }
        $key = Str::random(40);
        DB::table('sync_branches')->updateOrInsert(
            ['code' => $code],
            ['key_hash' => hash('sha256', $key), 'updated_at' => now(), 'created_at' => now()],
        );
        $this->info("Key for {$code} (shown only now; type it on that PC: Settings → This PC → Online sync):");
        $this->line($key);

        return self::SUCCESS;
    }
}
