<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class BranchController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json(['data' => DB::connection('mysql')->table('branches')->orderBy('id')->get()]);
    }

    public function sync(): JsonResponse
    {
        $mysql = DB::connection('mysql');
        $lock = $mysql->getDatabaseName();

        // Other POS processes use the same MySQL lock before taking a SQLite snapshot.
        if (! $mysql->selectOne('SELECT GET_LOCK(?, 4) AS acquired', [$lock], false)->acquired) {
            return response()->json(['message' => 'Branch table is busy.'], 503);
        }

        try {
            $sqlite = DB::connection('pos_sqlite');
            [$rows, $removed] = $sqlite->transaction(function () use ($sqlite): array {
                $rows = $sqlite->table('branches')
                    ->orderBy('id')
                    ->get(['id', 'name', 'code', 'business'])
                    ->map(fn (object $row): array => (array) $row)->all();
                $removed = $sqlite->table('branch_deletions as deleted')
                    ->whereNotExists(fn ($query) => $query->from('branches')->whereColumn('branches.id', 'deleted.id'))
                    ->orderBy('deleted.id')->pluck('deleted.id')->all();

                return [$rows, $removed];
            });

            $mysql->transaction(function () use ($mysql, $rows, $removed): void {
                if ($removed !== []) {
                    $mysql->table('branches')->whereIn('id', $removed)->delete();
                }

                if ($rows !== []) {
                    $mysql->table('branches')->upsert($rows, ['id'], ['name', 'code', 'business']);
                }
            });

            return response()->json(['rows' => array_map('array_values', $rows), 'removed' => $removed]);
        } finally {
            $mysql->selectOne('SELECT RELEASE_LOCK(?)', [$lock], false);
        }
    }
}
