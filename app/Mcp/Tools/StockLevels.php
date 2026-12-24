<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Attributes\Description;

#[Description('Stock in hand per product and branch from the stock book, with sale price, low-stock level and stock value from the books (the same as the balance sheet). Search by name, code or category, or ask only for low / out of stock items.')]
class StockLevels extends PosTool
{
    protected function answer(PosReader $pos, Request $request): array
    {
        $pos->need('admin.stock');
        $q = trim((string) $request->get('search', ''));
        $show = $request->get('show') ?: 'all';
        $business = $pos->business($request->get('business'));
        $out = [];
        foreach ($pos->codes($request->get('branch')) as $code) {
            $db = $pos->db($code);
            $args = [];
            $where = 'p.active = 1 AND COALESCE(p.is_service, 0) = 0';
            if ($q !== '') {
                $where .= ' AND (p.name LIKE ? OR p.code LIKE ? OR p.category LIKE ?)';
                array_push($args, "%{$q}%", "%{$q}%", "%{$q}%");
            }
            if ($business) {
                $where .= ' AND p.business = ?';
                $args[] = $business;
            }
            foreach ($pos->rows($db, "SELECT p.id, p.business, p.code, p.name, p.category, p.unit, p.sale_price, p.low_alert,
                    COALESCE((SELECT SUM(qty_delta) FROM stock_moves m WHERE m.product_id = p.id), 0) AS qty,
                    COALESCE((SELECT SUM(qty_delta * cost) FROM stock_moves m WHERE m.product_id = p.id), 0) AS worth
                FROM products p WHERE {$where} ORDER BY p.name", $args) as $r) {
                $qty = (float) $r['qty'];
                $low = (float) ($r['low_alert'] ?: 5);
                if (($show === 'low' && $qty > $low) || ($show === 'out' && $qty > 0)) {
                    continue;
                }
                $out[] = ['business' => $r['business'], 'branch' => $code, 'code' => $r['code'], 'name' => $r['name'], 'category' => $r['category'], 'unit' => $r['unit'],
                    'in_stock' => round($qty, 3), 'low_level' => $low, 'status' => $qty <= 0 ? 'out' : ($qty <= $low ? 'low' : 'ok'),
                    'sale_price' => PosReader::money($r['sale_price']), 'stock_value_at_cost' => PosReader::money((float) $r['worth'])];
            }
        }

        // each business and branch apart, with its own stock value
        $groups = [];
        foreach ($out as $item) {
            $key = $item['business'].'|'.$item['branch'];
            $groups[$key] ??= ['business' => PosReader::businessName($item['business']), 'branch' => $item['branch'], 'items' => 0, 'low' => 0, 'out' => 0, 'stock_value_at_cost' => 0];
            $groups[$key]['items']++;
            if ($item['status'] !== 'ok') {
                $groups[$key][$item['status']]++;
            }
            $groups[$key]['stock_value_at_cost'] = PosReader::money($groups[$key]['stock_value_at_cost'] + $item['stock_value_at_cost']);
        }

        return ['found' => count($out), 'by_business_and_branch' => array_values($groups), 'items' => array_slice($out, 0, 300)];
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'search' => $schema->string()->description('Name, code or category; leave out for all'),
            'show' => $schema->string()->enum(['all', 'low', 'out']),
            'branch' => $schema->string()->description('Branch code; leave out for all'),
            'business' => $schema->string()->enum(['pets_medic', 'khosa_traders', 'both']),
        ];
    }
}
