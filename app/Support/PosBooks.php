<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * Which POS books Laravel reads. Normally the PC's own books (POS_SQLITE_PATH). On the online
 * head office (owner, 2026-12-16) it may read the live copy of one branch it received, kept by
 * online sync beside the books in `branches/<CODE>.sqlite`. Only that folder, only a branch code.
 */
class PosBooks
{
    public static function useBranchCopy(string $code): void
    {
        abort_unless(preg_match('/\A[A-Za-z0-9-]{1,12}\z/', $code) === 1, 422, 'Not a branch code.');
        $books = (string) config('database.connections.pos_sqlite.database');
        $file = realpath(dirname($books).DIRECTORY_SEPARATOR.'branches'.DIRECTORY_SEPARATOR.strtoupper($code).'.sqlite');
        $folder = realpath(dirname($books).DIRECTORY_SEPARATOR.'branches');
        abort_unless($file !== false && $folder !== false && dirname($file) === $folder, 422, 'No copy of that branch here.');
        config(['database.connections.pos_sqlite.database' => $file]);
        DB::purge('pos_sqlite');
    }
}
