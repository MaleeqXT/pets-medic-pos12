<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Attributes\Description;
use PDO;

#[Description('The full ledger (statement) of one customer or supplier: balance brought forward, every bill, visit, payment, return and correction in the period with date, time, items (qty x price), debit, credit and running balance, then the closing balance. Get branch and account_id from find_accounts. Old Retail Plus history is not on this site.')]
class AccountLedger extends PosTool
{
    /** Live balances from the ledger (customer side ar, supplier side ap), up to a date if given. */
    public static function balances(PosReader $pos, PDO $db, int $id, ?string $upTo): array
    {
        $cond = $upTo ? ' AND datetime <= ?' : '';
        $args = $upTo ? [$id, $upTo.' 23:59:59'] : [$id];
        $ar = (float) $pos->value($db, "SELECT COALESCE(SUM(debit - credit), 0) FROM ledger WHERE account = 'ar' AND party_id = ?".$cond, $args);
        $ap = (float) $pos->value($db, "SELECT COALESCE(SUM(credit - debit), 0) FROM ledger WHERE account = 'ap' AND party_id = ?".$cond, $args);

        return ['customer_owes' => PosReader::money($ar), 'we_owe_supplier' => PosReader::money($ap)];
    }

    protected function answer(PosReader $pos, Request $request): array
    {
        $pos->need('admin.sales');
        [$code] = $pos->codes((string) $request->get('branch', ''));
        $id = (int) $request->get('account_id');
        $from = PosReader::date($request->get('from'), 'from');
        $to = PosReader::date($request->get('to'), 'to');
        $db = $pos->db($code);
        $party = $pos->rows($db, 'SELECT id, name, type, business, phone, whatsapp, farm_name, address, credit_limit FROM parties WHERE id = ?', [$id])[0] ?? null;
        if (! $party) {
            throw new \RuntimeException("No account {$id} at branch {$code}.");
        }
        $pos->business($party['business']); // refuses the other business
        $side = $request->get('side') ?: ($party['type'] === 'supplier' ? 'supplier' : 'customer');
        $account = $side === 'supplier' ? 'ap' : 'ar';
        $sign = $account === 'ar' ? 1 : -1; // + = they owe us (ar) / we owe them (ap)

        $before = 0.0;
        if ($from) {
            $before = $sign * (float) $pos->value($db, 'SELECT COALESCE(SUM(debit - credit), 0) FROM ledger WHERE account = ? AND party_id = ? AND datetime < ?', [$account, $id, $from.' 00:00:00']);
        }
        $where = 'account = ? AND party_id = ?'.($from ? ' AND datetime >= ?' : '').($to ? ' AND datetime <= ?' : '');
        $args = array_values(array_filter([$account, $id, $from ? $from.' 00:00:00' : null, $to ? $to.' 23:59:59' : null], fn ($v) => $v !== null));
        $rows = $pos->rows($db, "SELECT ref_table, ref_id, MIN(datetime) AS datetime, SUM(debit) AS debit, SUM(credit) AS credit, MAX(note) AS note, MAX(reversed_of) AS reversed_of
            FROM ledger WHERE {$where} GROUP BY ref_table, ref_id ORDER BY MIN(datetime), MIN(id)", $args);

        $balance = $before;
        $entries = [];
        foreach ($rows as $r) {
            $balance += $sign * ((float) $r['debit'] - (float) $r['credit']);
            $entries[] = [
                'date_time' => $r['datetime'],
                'what' => self::kind($r['ref_table']).($r['reversed_of'] ? ' (correction / reversal)' : ''),
                'ref' => self::number($pos, $db, $r['ref_table'], (int) $r['ref_id']),
                'details' => self::details($pos, $db, $r['ref_table'], (int) $r['ref_id']),
                'note' => $r['note'],
                'debit' => PosReader::money($r['debit']),
                'credit' => PosReader::money($r['credit']),
                'balance' => PosReader::money($balance),
            ];
        }

        return [
            'branch' => $code,
            'account' => $party,
            'side' => $side === 'supplier' ? 'supplier (balance = what we owe them)' : 'customer (balance = what they owe us; minus = advance)',
            'period' => ['from' => $from ?? 'start', 'to' => $to ?? 'today'],
            'brought_forward' => PosReader::money($before),
            'entries' => $entries,
            'closing_balance' => PosReader::money($balance),
            'total_debit' => PosReader::money(array_sum(array_column($entries, 'debit'))),
            'total_credit' => PosReader::money(array_sum(array_column($entries, 'credit'))),
            'note' => 'A bill paid in full at the counter does not touch the account, so it is not listed here (only credit and part-paid bills are).',
        ];
    }

    /** The document's number as the POS prints it (src/docnumbers.js): INV-B4-000123. */
    public static function number(PosReader $pos, PDO $db, string $table, int $id): string
    {
        $tell = ['payments' => 'direction', 'orders' => 'kind', 'vouchers' => 'kind'][$table] ?? "''";
        try {
            $r = $pos->rows($db, "SELECT branch_id, {$tell} AS tell FROM {$table} WHERE id = ?", [$id])[0] ?? null;
        } catch (\PDOException) {
            $r = null; // a branch on an older app may lack a table
        }
        $prefix = match ($table) {
            'sales' => 'INV',
            'payments' => ($r['tell'] ?? '') === 'out' ? 'PAY' : 'REC',
            'orders' => ($r['tell'] ?? '') === 'purchase' ? 'ORD' : 'SO',
            'vouchers' => ($r['tell'] ?? '') === 'journal' ? 'JV' : 'VCH',
            'purchases' => 'PO',
            'sale_returns' => 'SR',
            'purchase_returns' => 'PR',
            'opd' => 'OPD',
            'expenses' => 'EXP',
            'opening_entries' => 'OB',
            'staff_advances' => 'ADV',
            'salary_payments' => 'SAL',
            default => strtoupper($table),
        };

        return $prefix.($r ? '-B'.$r['branch_id'] : '').'-'.str_pad((string) $id, 6, '0', STR_PAD_LEFT);
    }

    public static function kind(?string $t): string
    {
        return match ($t) {
            'sales' => 'Sale bill',
            'opd' => 'Clinic visit',
            'payments' => 'Payment',
            'sale_returns' => 'Sale return',
            'purchases' => 'Purchase order',
            'purchase_returns' => 'Purchase return',
            'opening_entries' => 'Opening balance',
            'vouchers' => 'Journal voucher',
            'expenses' => 'Expense',
            'staff_advances' => 'Staff advance',
            'salary_payments' => 'Salary',
            default => (string) $t,
        };
    }

    /** A short line of what the record was: items, method, bank reference. */
    public static function details(PosReader $pos, PDO $db, ?string $table, int $id): string
    {
        try {
            return self::describe($pos, $db, $table, $id);
        } catch (\PDOException) {
            return ''; // a branch on an older app may lack a table
        }
    }

    private static function describe(PosReader $pos, PDO $db, ?string $table, int $id): string
    {
        $items = fn (string $sql) => implode(', ', array_map(
            fn ($l) => trim(($l['name'] ?? 'item').($l['code'] ? ' ['.$l['code'].']' : '')).' ('.(float) $l['qty'].' x '.PosReader::money($l['unit_price']).')',
            $pos->rows($db, $sql, [$id]),
        ));

        return match ($table) {
            'sales' => (function () use ($pos, $db, $id, $items) {
                $s = $pos->rows($db, 'SELECT total, paid, payment_method FROM sales WHERE id = ?', [$id])[0] ?? null;

                return ($s ? 'Bill '.PosReader::money($s['total']).', paid '.PosReader::money($s['paid']).' ('.$s['payment_method'].'). ' : '')
                    .$items('SELECT p.name, p.code, l.qty, l.unit_price FROM sale_lines l LEFT JOIN products p ON p.id = l.product_id WHERE l.sale_id = ?');
            })(),
            'sale_returns' => 'Returned: '.$items('SELECT p.name, p.code, l.qty, l.unit_price FROM sale_return_lines l LEFT JOIN products p ON p.id = l.product_id WHERE l.return_id = ?'),
            'opd' => (function () use ($pos, $db, $id, $items) {
                $o = $pos->rows($db, 'SELECT service_name, patient, doctor, amount, paid FROM opd WHERE id = ?', [$id])[0] ?? null;

                return $o ? trim(($o['service_name'] ?? '').' '.($o['patient'] ? 'for '.$o['patient'] : '').' Dr '.($o['doctor'] ?? '').'. '
                    .$items('SELECT p.name, p.code, l.qty, l.unit_price FROM opd_lines l LEFT JOIN products p ON p.id = l.product_id WHERE l.opd_id = ?')) : '';
            })(),
            'payments' => (function () use ($pos, $db, $id) {
                $p = $pos->rows($db, 'SELECT direction, amount, discount, payment_method, bank_ref FROM payments WHERE id = ?', [$id])[0] ?? null;

                return $p ? ($p['direction'] === 'in' ? 'Received ' : 'Paid ').PosReader::money($p['amount']).' by '.$p['payment_method']
                    .($p['discount'] ? ', discount '.PosReader::money($p['discount']) : '').($p['bank_ref'] ? ', bank ref '.$p['bank_ref'] : '') : '';
            })(),
            default => '',
        };
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'branch' => $schema->string()->description('Branch code from find_accounts')->required(),
            'account_id' => $schema->integer()->description('account_id from find_accounts')->required(),
            'from' => $schema->string()->description('First day, YYYY-MM-DD (leave out for the whole history)'),
            'to' => $schema->string()->description('Last day, YYYY-MM-DD (leave out for today)'),
            'side' => $schema->string()->enum(['customer', 'supplier'])->description('Only for an account that is both'),
        ];
    }
}
