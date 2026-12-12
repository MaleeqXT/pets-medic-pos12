<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

class ProductController extends Controller
{
    private const COLUMNS = [
        'id', 'code', 'name', 'urdu_name', 'company', 'category', 'unit', 'cost', 'sale_price',
        'trade_price', 'low_alert', 'is_service', 'business', 'active', 'extra',
    ];

    /** Makes the products table match the POS books: new, changed and deleted products. */
    public function sync(): JsonResponse
    {
        // One at a time, so an older copy of the list can never overwrite a newer one.
        return Cache::lock('pos-products-sync', 30)->block(5, function (): JsonResponse {
            $pos = DB::connection('pos_sqlite');
            [$branch, $rows] = $pos->transaction(fn (): array => [
                (int) ($pos->table('settings')->where('key', 'current_branch_id')->value('value') ?? 1),
                $pos->table('products')->orderBy('id')->get(self::COLUMNS),
            ]);
            $rows = $rows->map(fn (object $row): array => ['branch_id' => $branch] + (array) $row);

            DB::transaction(function () use ($branch, $rows): void {
                $mine = fn () => DB::table('products')->where('branch_id', $branch);
                $mine()->pluck('id')->diff($rows->pluck('id'))->chunk(500)
                    ->each(fn ($gone) => $mine()->whereIn('id', $gone->all())->delete());
                $rows->chunk(500)->each(fn ($part) => DB::table('products')
                    ->upsert($part->values()->all(), ['branch_id', 'id'], array_slice(self::COLUMNS, 1)));
            });

            return response()->json(['saved' => $rows->count()]);
        });
    }
}
