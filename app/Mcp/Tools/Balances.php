<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Attributes\Description;

#[Description('Who owes us (customers) or whom we owe (suppliers) on any date. Each business and each branch is listed apart, biggest first, with phone, last bill and last payment, and a total per branch and per business. Accounts at zero are left out; advances are listed apart.')]
class Balances extends PosTool
{
    protected function answer(PosReader $pos, Request $request): array
    {
        $pos->need('admin.sales');
        $side = $request->get('side') === 'suppliers' ? 'suppliers' : 'customers';
        $account = $side === 'suppliers' ? 'ap' : 'ar';
        $sign = $account === 'ar' ? 'debit - credit' : 'credit - debit';
        $asOf = PosReader::date($request->get('as_of'), 'as_of') ?? date('Y-m-d');
        $limit = max(1, min(500, (int) ($request->get('limit') ?: 100)));
        $codes = $pos->codes($request->get('branch'));
        $out = [];
        foreach ($pos->businesses($request->get('business')) as $business) {
            $branches = [];
            foreach ($codes as $code) {
                $db = $pos->db($code);
                $rows = $pos->rows($db, "SELECT p.id AS account_id, p.name, p.phone, p.farm_name, p.credit_limit,
                        ROUND(SUM(l.{$sign}), 2) AS balance,
                        MAX(CASE WHEN l.ref_table IN ('sales','opd','purchases') THEN l.datetime END) AS last_bill,
                        MAX(CASE WHEN l.ref_table = 'payments' THEN l.datetime END) AS last_payment
                    FROM ledger l JOIN parties p ON p.id = l.party_id
                    WHERE l.account = ? AND l.datetime <= ? AND p.business = ?
                    GROUP BY p.id HAVING ABS(balance) >= 0.5 ORDER BY balance DESC", [$account, $asOf.' 23:59:59', $business]);
                if ($rows === []) {
                    continue;
                }
                $owing = array_values(array_filter($rows, fn ($r) => $r['balance'] > 0));
                $advance = array_values(array_filter($rows, fn ($r) => $r['balance'] < 0));
                $branches[] = [
                    'branch' => $code,
                    'branch_name' => $pos->branchInfo($code)['name'],
                    'total_owing' => PosReader::money(array_sum(array_column($owing, 'balance'))),
                    'accounts_owing' => count($owing),
                    'list' => array_slice($owing, 0, $limit),
                    'paid_in_advance' => $advance,
                ];
            }
            $out[] = [
                'business' => PosReader::businessName($business),
                'total_owing' => PosReader::money(array_sum(array_column($branches, 'total_owing'))),
                'branches' => $branches,
            ];
        }

        return [
            'side' => $side === 'suppliers' ? 'suppliers: what we owe' : 'customers: what they owe us',
            'as_of' => $asOf,
            'businesses' => $out,
            'note' => 'Each business and branch is kept apart; add them up only if asked for a combined figure.',
        ];
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'side' => $schema->string()->enum(['customers', 'suppliers'])->required(),
            'as_of' => $schema->string()->description('Date YYYY-MM-DD; leave out for today'),
            'branch' => $schema->string()->description('Branch code (ST, QR, BH, KT); leave out for all'),
            'business' => $schema->string()->enum(['pets_medic', 'khosa_traders', 'both']),
            'limit' => $schema->integer()->description('How many per branch (default 100)'),
        ];
    }
}
