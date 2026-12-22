<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Attributes\Description;

#[Description('Find customers and suppliers by name, phone or farm name, with what each owes now. Use it to get the branch and account id that account_ledger needs. Balance: customers = what they owe us (minus = paid in advance); suppliers = what we owe them.')]
class FindAccounts extends PosTool
{
    protected function answer(PosReader $pos, Request $request): array
    {
        $pos->need('admin.sales');
        $q = trim((string) $request->get('search', ''));
        if (mb_strlen($q) < 2) {
            throw new \RuntimeException('Type at least 2 letters of the name or phone.');
        }
        $business = $pos->business($request->get('business'));
        $out = [];
        foreach ($pos->codes($request->get('branch')) as $code) {
            $db = $pos->db($code);
            $like = '%'.$q.'%';
            $rows = $pos->rows($db, 'SELECT id, name, type, business, phone, farm_name, address, credit_limit, active FROM parties
                WHERE (name LIKE ? OR phone LIKE ? OR whatsapp LIKE ? OR farm_name LIKE ?)'.($business ? ' AND business = ?' : '').'
                ORDER BY active DESC, name LIMIT 30', array_values(array_filter([$like, $like, $like, $like, $business])));
            foreach ($rows as $r) {
                $out[] = ['branch' => $code, 'account_id' => (int) $r['id']] + $r + AccountLedger::balances($pos, $db, (int) $r['id'], null);
            }
        }

        return ['search' => $q, 'found' => count($out), 'accounts' => array_slice($out, 0, 50)];
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'search' => $schema->string()->description('Part of the name, phone or farm name')->required(),
            'branch' => $schema->string()->description('Branch code (e.g. ST, QR, BH, KT); leave out for all'),
            'business' => $schema->string()->enum(['pets_medic', 'khosa_traders', 'both']),
        ];
    }
}
