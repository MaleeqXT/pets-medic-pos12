<?php

namespace App\Http\Controllers;

use App\Support\BooksCopy;
use App\Support\PosBooks;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

class BooksController extends Controller
{
    /** Makes MySQL match the POS books. Practice books go to a database of their own. */
    public function sync(Request $request, BooksCopy $copy): JsonResponse
    {
        $request->validate([
            'full' => 'boolean',
            'practice' => 'nullable|string|max:500',
            'branch' => 'nullable|string|max:12',
        ]);
        // the head office names a branch copy it received (src/db/branchcopies-mysql.js)
        if ($request->filled('branch')) {
            PosBooks::useBranchCopy($request->input('branch'));
        }
        $practice = $request->input('practice');
        if ($practice !== null) {
            $practice = $this->practiceFile($practice);
            config(['database.connections.pos_sqlite.database' => $practice]);
            DB::purge('pos_sqlite');
            $this->makePracticeDatabase();
        }
        set_time_limit(300); // the first copy of old books

        return Cache::lock('pos-books-sync', 300)->block(5, fn (): JsonResponse => response()->json([
            'saved' => $copy->run(
                DB::connection('pos_sqlite'),
                DB::connection($practice ? 'pos_practice' : null),
                $practice ? [] : ['branches', 'branch_deletions', 'products'], // BranchController, ProductController
                $request->boolean('full'),
            ),
        ]));
    }

    /** Only a practice server's own temporary books may be named, never any other file. */
    private function practiceFile(string $path): string
    {
        $file = realpath($path);
        $inside = $file !== false
            && strcasecmp(dirname($file, 2), (string) realpath(sys_get_temp_dir())) === 0
            && str_starts_with(basename(dirname($file)), 'pm-web-demo-')
            && basename($file) === 'petsmedic.sqlite';
        abort_unless($inside, 422, 'Not a practice database.');

        return $file;
    }

    private function makePracticeDatabase(): void
    {
        $practice = config('database.connections.pos_practice')
            ?? [...config('database.connections.mysql'), 'url' => null, 'database' => config('pos.practice_database')];
        config(['database.connections.pos_practice' => $practice]);
        if ($practice['driver'] === 'mysql') {
            $name = str_replace('`', '``', $practice['database']);
            DB::connection('mysql')->statement("CREATE DATABASE IF NOT EXISTS `{$name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }
}
