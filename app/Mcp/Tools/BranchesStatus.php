<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\Server\Attributes\Description;

#[Description('Which branches have sent their POS books to this site and when each last sent. Call this first if unsure which branch codes exist. Times follow the site clock (APP_TIMEZONE).')]
class BranchesStatus extends PosTool
{
    protected function answer(PosReader $pos, Request $request): array
    {
        return [
            'account' => $pos->user->name,
            'business' => PosReader::businessName($pos->user->posBusiness()),
            'branches' => array_map(fn (string $c): array => $pos->branchInfo($c), $pos->codes()),
            'note' => 'Each branch PC sends its books whenever it has internet; entries made since its last send are not here yet.',
        ];
    }

    public function schema(JsonSchema $schema): array
    {
        return [];
    }
}
