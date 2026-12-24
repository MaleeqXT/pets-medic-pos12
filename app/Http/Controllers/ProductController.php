<?php

namespace App\Http\Controllers;

use App\Support\PosBooks;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

class ProductController extends Controller
{
    private const COLUMNS = [
        'id', 'code', 'name', 'urdu_name', 'company', 'category', 'supplier', 'unit', 'cost',
        'sale_price', 'trade_price', 'low_alert', 'is_service', 'business', 'active', 'extra',
    ];

    /** Makes the products table match the POS books: new, changed and deleted products. */
    public function sync(Request $request): JsonResponse
    {
        // the head office names a branch copy it received (src/db/branchcopies-mysql.js)
        $request->validate(['branch' => 'nullable|string|max:12']);
        if ($request->filled('branch')) {
            PosBooks::useBranchCopy($request->input('branch'));
        }

        // One at a time, so an older copy of the list can never overwrite a newer one.
        return Cache::lock('pos-products-sync', 30)->block(5, function (): JsonResponse {
            $pos = DB::connection('pos_sqlite');
            // books of an older app (a branch copy) may not have the newest columns yet
            $columns = array_values(array_intersect(self::COLUMNS, $pos->getSchemaBuilder()->getColumnListing('products')));
            [$branch, $rows] = $pos->transaction(fn (): array => [
                (int) ($pos->table('settings')->where('key', 'current_branch_id')->value('value') ?? 1),
                $pos->table('products')->orderBy('id')->get($columns),
            ]);
            $rows = $rows->map(fn (object $row): array => ['branch_id' => $branch] + (array) $row);

            DB::transaction(function () use ($branch, $rows, $columns): void {
                $mine = fn () => DB::table('products')->where('branch_id', $branch);
                $mine()->pluck('id')->diff($rows->pluck('id'))->chunk(500)
                    ->each(fn ($gone) => $mine()->whereIn('id', $gone->all())->delete());
                $rows->chunk(500)->each(fn ($part) => DB::table('products')
                    ->upsert($part->values()->all(), ['branch_id', 'id'], array_slice($columns, 1)));
            });

            return response()->json(['saved' => $rows->count()]);
        });
    }
}
