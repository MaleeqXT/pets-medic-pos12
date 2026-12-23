<?php

namespace App\Services\WhatsApp;

use App\Support\BranchStore;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use PDO;

/**
 * Who owes how much, straight from the ledger of the POS books (read-only): this PC's own books and
 * the copies of the other branches; on the hosted site, the books each branch sent. The same rule as
 * the app: a customer's balance is the sum of their `ar` rows, reversals net out by themselves.
 */
class CreditCustomers
{
    private const FIGURES = ['balance', 'previous', 'new_credit', 'paid', 'total_credit', 'total_paid'];

    /** @return list<array{code: string, name: string, self: bool, as_of: int, db: PDO}> */
    public static function books(): array
    {
        if (config('pos.hosted')) {
            return array_map(fn (string $c): array => self::book($c, BranchStore::file($c), BranchStore::read($c), false), BranchStore::codes());
        }
        $file = (string) config('database.connections.pos_sqlite.database');
        $own = DB::connection('pos_sqlite')->getPdo();
        $code = self::one($own, "SELECT code FROM branches WHERE id = (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'current_branch_id')") ?: 'PC';
        $head = self::one($own, "SELECT value FROM settings WHERE key = 'head_office'") === '1';
        $books = $head ? [] : [self::book($code, $file, $own, true)];
        foreach (glob(dirname($file).'/branches/*.sqlite') ?: [] as $copy) {
            $c = basename($copy, '.sqlite');
            if (preg_match(BranchStore::CODE, $c) === 1 && ($head || $c !== $code)) {
                $books[] = self::book($c, $copy, new PDO('sqlite:'.$copy, options: [
                    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                    PDO::SQLITE_ATTR_OPEN_FLAGS => PDO::SQLITE_OPEN_READONLY,
                ]), false);
            }
        }

        return $books;
    }

    private static function book(string $code, string $file, PDO $db, bool $self): array
    {
        clearstatcache();

        return [
            'code' => $code,
            'name' => self::one($db, 'SELECT name FROM branches WHERE code = ?', [$code]) ?: $code,
            'self' => $self,
            'as_of' => $self ? now()->getTimestamp() : max((int) @filemtime($file), (int) @filemtime($file.'-wal')),
            'db' => $db,
        ];
    }

    private static function one(PDO $db, string $sql, array $args = []): mixed
    {
        $st = $db->prepare($sql);
        $st->execute($args);

        return $st->fetchColumn();
    }

    /** Every customer account in one branch's books, used or not, with this month's figures. */
    private static function in(array $book, string $business, CarbonImmutable $now): array
    {
        $from = $now->startOfMonth()->toDateString();
        $sum = fn (string $when, string $what): string => "COALESCE(SUM(CASE WHEN {$when} THEN {$what} ELSE 0 END), 0)";
        $st = $book['db']->prepare("SELECT p.id, p.name, p.phone, p.whatsapp, COALESCE(SUM(l.debit - l.credit), 0) AS balance,
                {$sum("l.datetime < :a OR l.ref_table = 'opening_entries'", 'l.debit - l.credit')} AS previous,
                {$sum("l.datetime >= :b AND l.ref_table NOT IN ('payments', 'opening_entries')", 'l.debit - l.credit')} AS new_credit,
                {$sum("l.datetime >= :c AND l.ref_table = 'payments'", 'l.credit - l.debit')} AS paid,
                {$sum("l.ref_table <> 'payments'", 'l.debit - l.credit')} AS total_credit,
                {$sum("l.ref_table = 'payments'", 'l.credit - l.debit')} AS total_paid
            FROM parties p LEFT JOIN ledger l ON l.party_id = p.id AND l.account = 'ar'
            WHERE p.business = :biz AND p.type IN ('customer', 'both') GROUP BY p.id");
        $st->execute(['a' => $from, 'b' => $from, 'c' => $from, 'biz' => $business]);

        return array_map(fn (array $r): array => [
            'branch' => $book['code'],
            'branch_name' => $book['name'],
            'self' => $book['self'],
            'party_id' => (int) $r['id'],
            'name' => (string) $r['name'],
            'phone_raw' => (string) ($r['whatsapp'] ?: $r['phone']),
        ] + array_map(floatval(...), array_intersect_key($r, array_flip(self::FIGURES))), $st->fetchAll(PDO::FETCH_ASSOC));
    }

    /**
     * Every credit customer of a business, highest balance first; previous + new - paid = balance,
     * for the month so far (an opening balance counts as previous, returns make new smaller).
     *
     * One person can have an account of the same name in two branches' books (Satellite Town's
     * customers were added on this PC too). They count as one: one balance, one message. The number
     * typed on this PC wins, because the other branch's books cannot be changed here.
     *
     * @param  list<array<string, mixed>>  $books
     * @return list<array<string, mixed>>
     */
    public static function all(array $books, string $business, CarbonImmutable $now, string $country = '92'): array
    {
        $groups = [];
        foreach ($books as $book) {
            $rows = self::in($book, $business, $now);
            $names = array_count_values(array_map(fn (array $r): string => self::sameName($r['name']), $rows));
            foreach ($rows as $r) {
                $name = self::sameName($r['name']);
                // two people of one name in the same books: they cannot be told apart elsewhere
                $alone = $name === '' || $names[$name] > 1;
                $groups[$alone ? $r['branch'].':'.$r['party_id'] : 'name:'.$name][] = $r;
            }
        }
        $out = [];
        foreach ($groups as $rows) {
            usort($rows, fn (array $a, array $b): int => $b['total_credit'] <=> $a['total_credit'] ?: strcmp($a['branch'], $b['branch']));
            $main = $rows[0];
            foreach (self::FIGURES as $f) {
                $main[$f] = round(array_sum(array_column($rows, $f)), 2);
            }
            if ($main['total_credit'] == 0 && $main['balance'] == 0) {
                continue; // never bought on credit
            }
            $main['accounts'] = array_map(fn (array $r): string => $r['branch'].':'.$r['party_id'], $rows);
            usort($rows, fn (array $a, array $b): int => (int) $b['self'] <=> (int) $a['self']);
            foreach ($rows as $r) {
                if (PhoneNumber::normalize($r['phone_raw'], $country) !== null) {
                    $main['phone_raw'] = $r['phone_raw'];
                    break;
                }
            }
            $out[] = $main;
        }
        usort($out, fn (array $a, array $b): int => $b['balance'] <=> $a['balance'] ?: strcmp($a['name'], $b['name']));

        return $out;
    }

    /** The same rule as sameName in src/renderer/people.js. */
    private static function sameName(string $name): string
    {
        return trim(preg_replace('/[^a-z0-9]+/', ' ', strtolower($name)));
    }
}
