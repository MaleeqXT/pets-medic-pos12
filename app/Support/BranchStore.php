<?php

namespace App\Support;

use PDO;
use RuntimeException;

/**
 * The books each branch PC sent over online sync, kept here as one SQLite file per branch with the
 * same tables as the PC's own books (`<folder>/<CODE>.sqlite`). Laravel on shared hosting is the
 * sync server (SyncController); the Claude connector reads these files (App\Mcp\PosTools).
 * The same rules as src/db/sync.js applyRows: a row is put back by its rowid, null = deleted.
 */
class BranchStore
{
    private const NAME = '/\A[A-Za-z_][A-Za-z0-9_]*\z/';

    public const CODE = '/\A[A-Z0-9-]{1,12}\z/';

    public static function folder(): string
    {
        $dir = (string) config('pos.branch_store');
        if (! is_dir($dir) && ! mkdir($dir, 0770, true) && ! is_dir($dir)) {
            throw new RuntimeException('The branch folder cannot be made.');
        }

        return $dir;
    }

    public static function file(string $code): string
    {
        if (preg_match(self::CODE, $code) !== 1) {
            throw new RuntimeException('Not a branch code.');
        }

        return self::folder().DIRECTORY_SEPARATOR.$code.'.sqlite';
    }

    /** Codes of the branches that have a copy here. @return list<string> */
    public static function codes(): array
    {
        return collect(glob(self::folder().DIRECTORY_SEPARATOR.'*.sqlite') ?: [])
            ->map(fn (string $f): string => basename($f, '.sqlite'))
            ->filter(fn (string $c): bool => preg_match(self::CODE, $c) === 1)
            ->values()->all();
    }

    /** Starts the branch's copy again from its schema (first contact, or the PC's tables changed). */
    public static function reset(string $code, array $items, int $version): void
    {
        $file = self::file($code);
        $tmp = $file.'.building';
        @unlink($tmp);
        $db = self::pdo($tmp);
        foreach (['table', 'index'] as $type) {
            foreach ($items as $item) {
                if (($item['type'] ?? '') !== $type) {
                    continue;
                }
                if (! is_string($item['name'] ?? null) || preg_match(self::NAME, $item['name']) !== 1 || ! is_string($item['sql'] ?? null)) {
                    throw new RuntimeException('bad schema');
                }
                $sql = $item['sql'];
                if (! preg_match('/\ACREATE\s+(TABLE|(UNIQUE\s+)?INDEX)\s/i', $sql)) {
                    throw new RuntimeException('bad schema');
                }
                // the PC already checked uniqueness; rows arrive table by table
                $db->exec($type === 'index' ? preg_replace('/\ACREATE\s+UNIQUE\s+INDEX/i', 'CREATE INDEX', $sql) : $sql);
            }
        }
        $db->exec('PRAGMA user_version = '.max(0, $version));
        $db = null;
        if (is_file($file)) {
            @copy($file, preg_replace('/\.sqlite\z/', '.previous.sqlite', $file));
        }
        if (! @rename($tmp, $file)) {
            copy($tmp, $file);
            @unlink($tmp);
        }
    }

    /** @param list<array{0:string,1:int,2:array|null}> $rows */
    public static function apply(string $code, array $rows): void
    {
        $db = self::pdo(self::file($code));
        $db->exec('PRAGMA foreign_keys = OFF');
        $db->beginTransaction();
        try {
            foreach ($rows as $row) {
                [$table, $rid, $data] = [$row[0] ?? null, $row[1] ?? null, $row[2] ?? null];
                if (! is_string($table) || preg_match(self::NAME, $table) !== 1 || ! is_int($rid)) {
                    throw new RuntimeException('bad row');
                }
                if ($data === null) {
                    $db->prepare("DELETE FROM \"{$table}\" WHERE rowid = ?")->execute([$rid]);

                    continue;
                }
                if (! is_array($data)) {
                    throw new RuntimeException('bad row');
                }
                $cols = array_keys($data);
                foreach ($cols as $c) {
                    if (! is_string($c) || preg_match(self::NAME, $c) !== 1) {
                        throw new RuntimeException('bad column');
                    }
                }
                $values = array_map(fn ($v) => is_array($v) && isset($v['$b']) && is_string($v['$b']) ? base64_decode($v['$b']) : $v, array_values($data));
                foreach ($values as $v) {
                    if (is_array($v)) {
                        throw new RuntimeException('bad value');
                    }
                }
                $list = implode('', array_map(fn ($c) => ", \"{$c}\"", $cols));
                $db->prepare("INSERT OR REPLACE INTO \"{$table}\" (rowid{$list}) VALUES (?".str_repeat(', ?', count($cols)).')')
                    ->execute([$rid, ...$values]);
            }
            $db->commit();
        } catch (\Throwable $e) {
            $db->rollBack();
            throw $e;
        }
    }

    /** A read-only connection to one branch's copy, for the Claude connector. */
    public static function read(string $code): PDO
    {
        $file = self::file($code);
        if (! is_file($file)) {
            throw new RuntimeException("No books from {$code} yet.");
        }
        $db = new PDO('sqlite:'.$file, null, null, [PDO::SQLITE_ATTR_OPEN_FLAGS => PDO::SQLITE_OPEN_READONLY]);
        $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        $db->exec('PRAGMA busy_timeout = 5000');

        return $db;
    }

    private static function pdo(string $file): PDO
    {
        $db = new PDO('sqlite:'.$file);
        $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $db->exec('PRAGMA busy_timeout = 5000');
        $db->exec('PRAGMA journal_mode = DELETE');

        return $db;
    }
}
