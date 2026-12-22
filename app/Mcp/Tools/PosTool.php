<?php

namespace App\Mcp\Tools;

use App\Mcp\PosReader;
use App\Models\User;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;
use RuntimeException;

/** Every POS tool only reads. A refusal or a bad input comes back as a plain sentence. */
#[IsReadOnly]
abstract class PosTool extends Tool
{
    abstract protected function answer(PosReader $pos, Request $request): array;

    public function handle(Request $request): Response
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return Response::error('Not signed in.');
        }
        try {
            return Response::json($this->answer(new PosReader($user), $request));
        } catch (RuntimeException $e) {
            return Response::error($e->getMessage());
        }
    }
}
