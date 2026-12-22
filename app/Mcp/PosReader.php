<?php

namespace App\Mcp;

use App\Models\User;
use App\Support\BranchStore;
use Illuminate\Support\Facades\DB;
use PDO;
use RuntimeException;

/**
 * What the Claude connector reads: the books each branch PC sent (App\Support\BranchStore). Read-only.
 * Owner, 2026-12-22: Claude sees everything (both businesses, every branch), so only an Admin login
 * may connect it; a cashier keeps seeing only the branches given to them, in the POS. Answers keep
 * each business and each branch apart, with totals beside them, never mixed into one figure.
 * Figures follow the app's rules: a balance comes from the ledger (ar = customers, ap = suppliers),
 * reversals are rows of their own and net out, money accounts are money:<method>.
 */
class PosReader
{
    /**
     * forClaude = true: the Claude connector (Admin only, sees everything). false: the hosted
     * site's own phone page (App\Support\HostedDashboard), where each login sees only its own
     * business and branches and needs the POS permission, as in the app.
     */
    public function __construct(public User $user, public bool $forClaude = true) {}

    /** Throws a plain sentence when the account may not use this. */
    public function need(string $permission): void
    {
        if (! $this->user->active) {
            throw new RuntimeException('This account is switched off.');
        }
        if ($this->forClaude && ! $this->user->isPosAdmin()) {
            throw new RuntimeException('Claude is only for the Admin login. Sign in to Claude with the Admin account.');
        }
        if (! $this->forClaude && ! $this->user->canPos($permission)) {
            throw new RuntimeException('This account may not see these figures.');
        }
    }

    /** null = both businesses (Admin), else pets_medic | khosa_traders. */
    public function business(?string $asked = null): ?string
    {
        $own = $this->user->posBusiness();
        if ($asked === null || $asked === '' || $asked === 'both') {
            return $own;
        }
        if (! in_array($asked, ['pets_medic', 'khosa_traders'], true)) {
            throw new RuntimeException('Business is pets_medic, khosa_traders or both.');
        }
        if ($own !== null && $own !== $asked) {
            throw new RuntimeException('This account works for '.self::businessName($own).' only.');
        }

        return $asked;
    }

    public static function businessName(?string $b): string
    {
        return match ($b) {
            'pets_medic' => 'The Pets Medic',
            'khosa_traders' => 'Khosa Traders',
            default => 'both businesses',
        };
    }

    /** Branch codes with books here that this account may see. @return list<string> */
    public function codes(?string $only = null): array
    {
        $seen = $this->user->posBranches();
        $codes = array_values(array_filter(BranchStore::codes(), fn (string $c): bool => in_array('*', $seen, true) || in_array($c, $seen, true)));
        if ($only !== null && $only !== '' && strtolower($only) !== 'all') {
            $only = strtoupper($only);
            if (! in_array($only, $codes, true)) {
                throw new RuntimeException("No books from branch {$only} that this account may see. Branches here: ".(implode(', ', $codes) ?: 'none yet').'.');
            }

            return [$only];
        }
        if ($codes === []) {
            throw new RuntimeException('No branch has sent its books to this site yet (or this account may see none of them).');
        }

        return $codes;
    }

    public function db(string $code): PDO
    {
        return BranchStore::read($code);
    }

    /** @return array<string, mixed> */
    public function branchInfo(string $code): array
    {
        $row = DB::table('sync_branches')->where('code', $code)->first();
        $db = $this->db($code);
        $name = $this->value($db, 'SELECT name FROM branches WHERE code = ?', [$code]);

        return ['code' => $code, 'name' => $name ?: $code, 'last_sent' => $row?->last_seen];
    }

    public function value(PDO $db, string $sql, array $args = []): mixed
    {
        $st = $db->prepare($sql);
        $st->execute($args);
        $v = $st->fetchColumn();

        return $v === false ? null : $v;
    }

    /** @return list<array<string, mixed>> */
    public function rows(PDO $db, string $sql, array $args = []): array
    {
        $st = $db->prepare($sql);
        $st->execute($args);

        return $st->fetchAll();
    }

    public function hasTable(PDO $db, string $table): bool
    {
        return (bool) $this->value($db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [$table]);
    }

    public static function date(?string $d, string $name): ?string
    {
        if ($d === null || $d === '') {
            return null;
        }
        if (preg_match('/\A\d{4}-\d{2}-\d{2}\z/', $d) !== 1 || strtotime($d) === false) {
            throw new RuntimeException("{$name} must be a date like 2026-12-01.");
        }

        return $d;
    }

    /** The businesses an answer covers, each reported apart. @return list<string> */
    public function businesses(?string $asked): array
    {
        $b = $this->business($asked);

        return $b ? [$b] : ['pets_medic', 'khosa_traders'];
    }

    public static function money(float|int|null $v): float
    {
        return round((float) $v, 2);
    }
}
