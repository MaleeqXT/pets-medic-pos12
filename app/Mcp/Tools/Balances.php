<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Attributes\Description;

#[Description('Who owes us (customers) or whom we owe (suppliers) on any date, biggest first, with phone, last bill and last payment, and the total. Accounts at zero are left out; advances are listed apart.')]
class Balances extends PosTool
{
    protected function answer(PosReader $pos, Request $request): array
    {
        $pos->need('admin.sales');
        $side = $request->get('side') === 'suppliers' ? 'suppliers' : 'customers';
        $account = $side === 'suppliers' ? 'ap' : 'ar';
        $sign = $account === 'ar' ? 'debit - credit' : 'credit - debit';
        $asOf = PosReader::date($request->get('as_of'), 'as_of') ?? date('Y-m-d');
        $business = $pos->business($request->get('business'));
        $owing = [];
        $advance = [];
        foreach ($pos->codes($request->get('branch')) as $code) {
            $db = $pos->db($code);
            $rows = $pos->rows($db, "SELECT p.id, p.name, p.phone, p.farm_name, p.business, p.credit_limit,
                    SUM(l.{$sign}) AS balance,
                    MAX(CASE WHEN l.ref_table IN ('sales','opd','purchases') THEN l.datetime END) AS last_bill,
                    MAX(CASE WHEN l.ref_table = 'payments' THEN l.datetime END) AS last_payment
                FROM ledger l JOIN parties p ON p.id = l.party_id
                WHERE l.account = ? AND l.datetime <= ?".($business ? ' AND p.business = ?' : '').'
                GROUP BY p.id HAVING ABS(balance) >= 0.5 ORDER BY balance DESC',
                array_values(array_filter([$account, $asOf.' 23:59:59', $business])));
            foreach ($rows as $r) {
                $r = ['branch' => $code, 'account_id' => (int) $r['id']] + $r;
                $r['balance'] = PosReader::money($r['balance']);
                unset($r['id']);
                $r['balance'] > 0 ? $owing[] = $r : $advance[] = $r;
            }
        }
        usort($owing, fn ($a, $b) => $b['balance'] <=> $a['balance']);
        $limit = max(1, min(500, (int) ($request->get('limit') ?: 100)));

        return [
            'side' => $side === 'suppliers' ? 'suppliers: what we owe' : 'customers: what they owe us',
            'as_of' => $asOf,
            'business' => PosReader::businessName($business),
            'total_owing' => PosReader::money(array_sum(array_column($owing, 'balance'))),
            'accounts_owing' => count($owing),
            'list' => array_slice($owing, 0, $limit),
            'paid_in_advance' => $advance,
            'total_advance' => PosReader::money(array_sum(array_column($advance, 'balance'))),
        ];
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'side' => $schema->string()->enum(['customers', 'suppliers'])->required(),
            'as_of' => $schema->string()->description('Date YYYY-MM-DD; leave out for today'),
            'branch' => $schema->string()->description('Branch code; leave out for all'),
            'business' => $schema->string()->enum(['pets_medic', 'khosa_traders', 'both']),
            'limit' => $schema->integer()->description('How many to list (default 100)'),
        ];
    }
}
