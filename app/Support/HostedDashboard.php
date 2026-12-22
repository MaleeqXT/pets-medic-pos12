<?php

namespace App\Support;

use App\Mcp\PosReader;
use App\Mcp\Tools\SalesSummary;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * The hosted site's page for a phone (owner, 2026-12-22: "see every branch from my phone").
 * Shared hosting cannot run the POS screens, so this page shows the figures the branches sent:
 * for each business, each branch apart and then the business total (never the two businesses
 * mixed): sale, returns, expenses, money received online, profit, and what customers owe.
 * Each login sees only its own business and branches, like in the POS; the figures need the
 * Business report permission (admin.ownerreport). Read-only.
 */
class HostedDashboard
{
    public const PERIODS = [
        'today' => 'Today',
        'yesterday' => 'Yesterday',
        'week' => 'Last 7 days',
        'month' => 'This month',
        'lastmonth' => 'Last month',
    ];

    /** @return array{0: string, 1: string} from, to */
    public static function range(string $period, ?string $today = null): array
    {
        $t = $today ?? date('Y-m-d');
        $d = fn (string $mod) => date('Y-m-d', strtotime($mod, strtotime($t)));

        return match ($period) {
            'yesterday' => [$d('-1 day'), $d('-1 day')],
            'week' => [$d('-6 days'), $t],
            'month' => [substr($t, 0, 8).'01', $t],
            'lastmonth' => [$d('first day of last month'), $d('last day of last month')],
            default => [$t, $t],
        };
    }

    /** @return array<string, mixed> everything the page shows */
    public static function build(User $user, string $period = 'today', ?string $today = null): array
    {
        $period = array_key_exists($period, self::PERIODS) ? $period : 'today';
        [$from, $to] = self::range($period, $today);
        $out = ['period' => $period, 'label' => self::PERIODS[$period], 'from' => $from, 'to' => $to,
            'businesses' => [], 'problem' => null, 'status' => []];
        $pos = new PosReader($user, false);

        try {
            $codes = $pos->codes();
        } catch (RuntimeException $e) {
            $out['problem'] = $e->getMessage();

            return $out;
        }
        foreach ($codes as $code) {
            $info = $pos->branchInfo($code);
            $out['status'][] = $info + ['minutes' => $info['last_sent'] ? intdiv(max(0, time() - strtotime($info['last_sent'])), 60) : null];
        }

        try {
            $pos->need('admin.ownerreport');
        } catch (RuntimeException $e) {
            $out['problem'] = $e->getMessage();

            return $out;
        }

        foreach ($pos->businesses(null) as $business) {
            $branches = [];
            foreach ($codes as $code) {
                $db = $pos->db($code);
                $f = SalesSummary::figures($pos, $db, $from, $to, $business);
                $owed = (float) $pos->value($db, "SELECT COALESCE(SUM(debit - credit), 0) FROM ledger WHERE account = 'ar' AND business = ? AND datetime <= ?", [$business, $to.' 23:59:59']);
                $any = abs($f['total_sale']) + abs($f['expenses']) + abs($f['returns']) + abs($owed) + array_sum($f['received_by_method']);
                $has = (bool) $pos->value($db, 'SELECT 1 FROM ledger WHERE business = ? LIMIT 1', [$business]);
                if (! $has && $any < 0.01) {
                    continue; // this branch keeps no books for this business
                }
                $branches[] = ['code' => $code, 'name' => $pos->branchInfo($code)['name'], 'owed' => PosReader::money($owed)] + $f;
            }
            if ($branches === []) {
                continue;
            }
            $total = ['code' => 'ALL', 'name' => 'All branches'];
            foreach (['total_sale', 'returns', 'expenses', 'online_received', 'cash_received', 'net_profit', 'owed', 'bills', 'clinic_visits'] as $k) {
                $total[$k] = PosReader::money(array_sum(array_column($branches, $k)));
            }
            $out['businesses'][] = ['key' => $business, 'name' => PosReader::businessName($business), 'branches' => $branches, 'total' => $total];
        }

        return $out;
    }

    /** Branches known to the site (for the page when there are no figures yet). */
    public static function keys(): Collection
    {
        return DB::table('sync_branches')->orderBy('code')->get();
    }
}
