<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Attributes\Description;
use PDO;

#[Description('Sales, returns, expenses, money received by method and profit for any period, per branch and in total (same figures as the Business report). Total sale is before returns; net profit takes out returns, cost of goods and expenses. Also the best-selling items.')]
class SalesSummary extends PosTool
{
    protected function answer(PosReader $pos, Request $request): array
    {
        $pos->need('admin.ownerreport');
        $from = PosReader::date($request->get('from'), 'from') ?? date('Y-m-01');
        $to = PosReader::date($request->get('to'), 'to') ?? date('Y-m-d');
        $codes = $pos->codes($request->get('branch'));
        $out = [];
        foreach ($pos->businesses($request->get('business')) as $business) {
            $per = [];
            foreach ($codes as $code) {
                $f = self::figures($pos, $pos->db($code), $from, $to, $business);
                if ($f['total_sale'] == 0 && $f['expenses'] == 0 && $f['returns'] == 0 && $f['received_by_method'] === []) {
                    continue; // nothing of this business at that branch
                }
                $per[$code] = ['branch' => $pos->branchInfo($code)['name']] + $f;
            }
            $total = [];
            foreach ($per as $f) {
                foreach ($f as $k => $v) {
                    if (is_numeric($v)) {
                        $total[$k] = PosReader::money(($total[$k] ?? 0) + $v);
                    }
                    if ($k === 'received_by_method') {
                        foreach ($v as $m => $a) {
                            $total['received_by_method'][$m] = PosReader::money(($total['received_by_method'][$m] ?? 0) + $a);
                        }
                    }
                }
            }
            $out[] = [
                'business' => PosReader::businessName($business),
                'total' => $total ?: 'No entries of this business in this period at these branches.',
                'per_branch' => $per,
                'best_sellers' => self::best($pos, array_keys($per), $from, $to, $business),
            ];
        }

        return [
            'period' => compact('from', 'to'),
            'businesses' => $out,
            'note' => 'Each business and branch is kept apart; the total of a business adds up its own branches only.',
        ];
    }

    public static function figures(PosReader $pos, PDO $db, string $from, string $to, ?string $business): array
    {
        $range = [$from.' 00:00:00', $to.' 23:59:59'];
        $biz = $business ? ' AND business = ?' : '';
        $args = $business ? [...$range, $business] : $range;
        $sum = fn (string $expr, string $cond) => (float) $pos->value($db, "SELECT COALESCE(SUM({$expr}), 0) FROM ledger WHERE datetime BETWEEN ? AND ?{$biz} AND {$cond}", $args);
        $rev = "account IN ('revenue:retail','revenue:opd','revenue:opd_products')";
        $totalSale = $sum('credit - debit', "{$rev} AND ref_table <> 'sale_returns'");
        $returns = $sum('debit - credit', "{$rev} AND ref_table = 'sale_returns'");
        $other = $sum('credit - debit', "account = 'revenue:other'");
        $cogs = $sum('debit - credit', "account = 'cogs'");
        $expenses = $sum('debit - credit', "account LIKE 'expense:%'");
        $methods = [];
        foreach ($pos->rows($db, "SELECT substr(account, 7) AS m, SUM(debit) AS v FROM ledger WHERE datetime BETWEEN ? AND ?{$biz}
            AND account LIKE 'money:%' AND ref_table IN ('sales','opd','payments') GROUP BY account", $args) as $r) {
            $methods[$r['m']] = PosReader::money($r['v']);
        }
        $count = fn (string $t) => (int) $pos->value($db, "SELECT COUNT(*) FROM {$t} WHERE datetime BETWEEN ? AND ?{$biz} AND reversed_of IS NULL
            AND id NOT IN (SELECT reversed_of FROM {$t} WHERE reversed_of IS NOT NULL)", $args);
        $online = array_sum(array_diff_key($methods, ['Cash' => 0]));

        return [
            'total_sale' => PosReader::money($totalSale),
            'returns' => PosReader::money($returns),
            'sale_after_returns' => PosReader::money($totalSale - $returns),
            'cost_of_goods' => PosReader::money($cogs),
            'gross_profit' => PosReader::money($totalSale - $returns - $cogs),
            'other_income' => PosReader::money($other),
            'expenses' => PosReader::money($expenses),
            'net_profit' => PosReader::money($totalSale - $returns - $cogs + $other - $expenses),
            'online_received' => PosReader::money($online),
            'cash_received' => PosReader::money($methods['Cash'] ?? 0),
            'received_by_method' => $methods,
            'bills' => $count('sales'),
            'clinic_visits' => $pos->hasTable($db, 'opd') ? $count('opd') : 0,
        ];
    }

    private static function best(PosReader $pos, array $codes, string $from, string $to, ?string $business): array
    {
        $items = [];
        foreach ($codes as $code) {
            $db = $pos->db($code);
            $args = [$from.' 00:00:00', $to.' 23:59:59'];
            if ($business) {
                $args[] = $business;
            }
            foreach ($pos->rows($db, 'SELECT p.name, p.code, SUM(l.qty) AS qty, SUM(l.line_total) AS amount FROM sale_lines l
                JOIN sales s ON s.id = l.sale_id LEFT JOIN products p ON p.id = l.product_id
                WHERE s.datetime BETWEEN ? AND ?'.($business ? ' AND s.business = ?' : '').' AND s.reversed_of IS NULL
                AND s.id NOT IN (SELECT reversed_of FROM sales WHERE reversed_of IS NOT NULL)
                GROUP BY l.product_id', $args) as $r) {
                $k = $r['code'] ?: $r['name'];
                $items[$k] ??= ['item' => $r['name'], 'code' => $r['code'], 'qty' => 0, 'amount' => 0];
                $items[$k]['qty'] += (float) $r['qty'];
                $items[$k]['amount'] = PosReader::money($items[$k]['amount'] + $r['amount']);
            }
        }
        usort($items, fn ($a, $b) => $b['amount'] <=> $a['amount']);

        return array_slice(array_values($items), 0, 15);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'from' => $schema->string()->description('First day YYYY-MM-DD (default: 1st of this month)'),
            'to' => $schema->string()->description('Last day YYYY-MM-DD (default: today)'),
            'branch' => $schema->string()->description('Branch code; leave out for all'),
            'business' => $schema->string()->enum(['pets_medic', 'khosa_traders', 'both']),
        ];
    }
}
