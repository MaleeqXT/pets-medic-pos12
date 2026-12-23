<?php

namespace App\Support;

use Illuminate\Database\Connection;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Collection;
use RuntimeException;

/**
 * Copies every table of the POS books (SQLite, the original) into MySQL, so all of it can be seen
 * in phpMyAdmin. The tables are made from the books' own schema: a table or column added to the
 * POS later appears here by itself. Nothing is ever read back from this copy.
 */
class BooksCopy
{
    /** Which PC's books a row came from. Also the mark of a table this class made. */
    private const PC = 'pc_branch';

    /** `users` is the Laravel sign-in table; the POS people get their own. */
    private const RENAMED = ['users' => 'pos_users'];

    /** Never leaves the books. */
    private const SECRET = ['users' => ['pin_hash']];

    /**
     * @param  list<string>  $skip  tables something else already copies
     * @param  bool  $full  compare every row; otherwise locked tables only send what is new
     * @return array<string, int> rows in each table
     */
    public function run(Connection $books, Connection $mysql, array $skip = [], bool $full = true): array
    {
        $tables = collect($books->select("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name"))
            ->pluck('name')->diff($skip)
            ->mapWithKeys(fn (string $name): array => [$name => $this->columns($books, $name)]);
        $tables->each(fn (Collection $columns, string $name) => $this->makeTable($mysql, $name, $columns));

        return $books->transaction(fn (): array => $mysql->transaction(function () use ($books, $mysql, $tables, $full): array {
            $branch = (int) ($books->table('settings')->where('key', 'current_branch_id')->value('value') ?? 1);

            return $tables->map(fn (Collection $columns, string $name): int => $this->copyRows($books, $mysql, $branch, $name, $columns, $full))->all();
        }));
    }

    private function columns(Connection $books, string $table): Collection
    {
        return collect($books->select('SELECT name, type, pk FROM pragma_table_info(?)', [$table]))
            ->reject(fn (object $column): bool => in_array($column->name, self::SECRET[$table] ?? [], true));
    }

    private function makeTable(Connection $mysql, string $table, Collection $columns): void
    {
        $schema = $mysql->getSchemaBuilder();
        $name = self::RENAMED[$table] ?? $table;
        // keys differ by capital letters too, as in the books
        $binary = in_array($mysql->getDriverName(), ['mysql', 'mariadb'], true) ? 'utf8mb4_bin' : null;
        $add = function (Blueprint $blueprint, object $column) use ($binary): void {
            $type = strtoupper($column->type);
            match (true) {
                $column->pk && $type === 'TEXT' => $blueprint->string($column->name, 191)->collation($binary),
                $type === 'INTEGER' => $blueprint->bigInteger($column->name)->nullable(! $column->pk),
                $type === 'TEXT' => $blueprint->longText($column->name)->nullable(),
                $type === 'BLOB' => $blueprint->binary($column->name)->nullable(),
                default => $blueprint->double($column->name)->nullable(! $column->pk),
            };
        };

        if (! $schema->hasTable($name)) {
            $schema->create($name, function (Blueprint $blueprint) use ($columns, $add): void {
                $blueprint->engine('InnoDB');
                $blueprint->unsignedBigInteger(self::PC);
                $columns->each(fn (object $column) => $add($blueprint, $column));
                $blueprint->primary([self::PC, ...$this->key($columns)]); // every PC numbers its own rows
            });

            return;
        }

        $existing = $schema->getColumnListing($name);
        if (! in_array(self::PC, $existing, true)) {
            throw new RuntimeException("The table {$name} belongs to something else; the POS copy must not change it.");
        }
        $new = $columns->whereNotIn('name', $existing);
        if ($new->isNotEmpty()) {
            $schema->table($name, fn (Blueprint $blueprint) => $new->each(fn (object $column) => $add($blueprint, $column)));
        }
    }

    /** @return list<string> */
    private function key(Collection $columns): array
    {
        return $columns->where('pk', '>', 0)->sortBy('pk')->pluck('name')->all();
    }

    private function copyRows(Connection $books, Connection $mysql, int $branch, string $table, Collection $columns, bool $full): int
    {
        $names = $columns->pluck('name')->all();
        $key = $this->key($columns);
        $id = $key[0];
        $mine = fn () => $mysql->table(self::RENAMED[$table] ?? $table)->where(self::PC, $branch);
        $rows = $books->table($table)->orderBy($id);
        $count = $books->table($table)->count();

        // A locked table (sales, ledger...) only grows, so the rows after the last copied one are enough,
        // unless the numbers do not add up (an older backup was put back).
        $last = ! $full && $this->isLocked($books, $table) ? $mine()->max($id) : null;
        if ($last !== null && $mine()->count() === $books->table($table)->where($id, '<=', $last)->count()) {
            $rows->where($id, '>', $last);
        } else {
            $mine()->pluck($id)->diff($books->table($table)->pluck($id))->chunk(500)
                ->each(fn (Collection $gone) => $mine()->whereIn($id, $gone->values()->all())->delete());
        }

        // Only rows that differ are written: reading is many times faster than writing, and the sign-in
        // server answers nobody while a copy runs (the compare at each start took a minute).
        $keyOf = fn (object $row): string => json_encode(array_map(fn (string $name): string => (string) $row->{$name}, $key));
        // whole numbers are read as a range, which is quicker than a list of 500
        $these = fn ($query, Collection $ids) => is_int($ids->first()) && is_int($ids->last())
            ? $query->whereBetween($id, [$ids->first(), $ids->last()])
            : $query->whereIn($id, $ids->values()->all());
        collect(array_unique($rows->pluck($id)->all()))->chunk(500)->each(function (Collection $ids) use ($books, $mysql, $mine, $these, $table, $branch, $names, $key, $id, $keyOf, $last): void {
            $part = $these($books->table($table), $ids)->get($names);
            if ($last === null) {
                $there = $these($mine(), $ids)->get($names)->keyBy($keyOf);
                $part = $part->reject(fn (object $row): bool => $there->has($keyOf($row)) && $this->sameRow($row, $there->get($keyOf($row)), $names));
            }
            $part->chunk(500)->each(fn (Collection $changed) => $mysql->table(self::RENAMED[$table] ?? $table)->upsert(
                $changed->map(fn (object $row): array => [self::PC => $branch] + (array) $row)->values()->all(),
                [self::PC, ...$key],
                array_values(array_diff($names, $key)) ?: [$id],
            ));
        });

        return $count;
    }

    /** Text must match letter for letter; numbers by value (5 and 5.0). In doubt: not the same. */
    private function sameRow(object $books, object $copy, array $names): bool
    {
        if ((array) $books === (array) $copy) {
            return true;
        }
        foreach ($names as $name) {
            $a = $books->{$name};
            $b = $copy->{$name};
            $numbers = (is_int($a) || is_float($a)) && (is_int($b) || is_float($b));
            if ($a !== $b && ! ($numbers && (float) $a === (float) $b)) {
                return false;
            }
        }

        return true;
    }

    /** Append-only: a trigger refuses every UPDATE (no WHEN condition). */
    private function isLocked(Connection $books, string $table): bool
    {
        return collect($books->select("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?", [$table]))
            ->contains(fn (object $trigger): bool => preg_match('/BEFORE\s+UPDATE\s+ON\s+\S+\s+BEGIN/i', $trigger->sql) === 1);
    }
}
