<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Attributes\Description;

#[Description('Every entry of one day at a branch (the Day book): bills with items, clinic visits, returns, expenses, payments received and paid, with time, customer, method and amount. Reversed entries are marked.')]
class DayEntries extends PosTool
{
    protected function answer(PosReader $pos, Request $request): array
    {
        $pos->need('admin.daybook');
        $day = PosReader::date($request->get('date'), 'date') ?? date('Y-m-d');
        $business = $pos->business($request->get('business'));
        $range = [$day.' 00:00:00', $day.' 23:59:59'];
        $out = [];
        foreach ($pos->codes($request->get('branch')) as $code) {
            $db = $pos->db($code);
            $args = $business ? [...$range, $business] : $range;
            $biz = $business ? ' AND x.business = ?' : '';
            $list = [];
            $add = function (string $table, string $sql) use ($pos, $db, $args, &$list) {
                foreach ($pos->rows($db, $sql, $args) as $r) {
                    $r['what'] = AccountLedger::kind($table).($r['reversed_of'] ? ' (correction of '.AccountLedger::number($pos, $db, $table, (int) $r['reversed_of']).')' : '');
                    $r['number'] = AccountLedger::number($pos, $db, $table, (int) $r['id']);
                    $r['reversed'] = (bool) $pos->value($db, "SELECT 1 FROM {$table} WHERE reversed_of = ?", [$r['id']]);
                    if ($table === 'sales' || $table === 'opd' || $table === 'sale_returns') {
                        $r['items'] = AccountLedger::details($pos, $db, $table, (int) $r['id']);
                    }
                    $list[] = $r;
                }
            };
            $add('sales', "SELECT x.id, x.business, x.datetime, c.name AS customer, x.payment_method, x.total AS amount, x.paid, x.reversed_of FROM sales x LEFT JOIN parties c ON c.id = x.customer_id WHERE x.datetime BETWEEN ? AND ?{$biz}");
            $add('sale_returns', "SELECT x.id, x.business, x.datetime, c.name AS customer, x.refund_method AS payment_method, -x.refund AS amount, x.note, x.reversed_of FROM sale_returns x LEFT JOIN parties c ON c.id = x.customer_id WHERE x.datetime BETWEEN ? AND ?{$biz}");
            if ($pos->hasTable($db, 'opd')) {
                $add('opd', "SELECT x.id, x.business, x.datetime, COALESCE(c.name, x.patient) AS customer, x.payment_method, x.amount, x.paid, x.reversed_of FROM opd x LEFT JOIN parties c ON c.id = x.customer_id WHERE x.datetime BETWEEN ? AND ?{$biz}");
            }
            $add('expenses', "SELECT x.id, x.business, x.datetime, x.category AS customer, x.payment_method, -x.amount AS amount, x.note, x.reversed_of FROM expenses x WHERE x.datetime BETWEEN ? AND ?{$biz}");
            $add('payments', "SELECT x.id, x.business, x.datetime, c.name AS customer, x.payment_method, CASE WHEN x.direction = 'in' THEN x.amount ELSE -x.amount END AS amount, x.discount, x.bank_ref, x.note, x.reversed_of FROM payments x LEFT JOIN parties c ON c.id = x.party_id WHERE x.datetime BETWEEN ? AND ?{$biz}");
            usort($list, fn ($a, $b) => strcmp($a['datetime'], $b['datetime']));
            $out[] = ['branch' => $code, 'entries' => $list, 'count' => count($list)];
        }

        return ['date' => $day, 'business' => PosReader::businessName($business), 'branches' => $out,
            'note' => 'Minus amounts are money out (returns, expenses, payments to suppliers).'];
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'date' => $schema->string()->description('Day YYYY-MM-DD (default today)'),
            'branch' => $schema->string()->description('Branch code; leave out for all'),
            'business' => $schema->string()->enum(['pets_medic', 'khosa_traders', 'both']),
        ];
    }
}
