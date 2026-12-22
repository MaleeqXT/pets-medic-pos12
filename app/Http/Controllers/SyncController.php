<?php

namespace App\Http\Controllers;

use App\Support\BranchStore;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * The online sync server for shared hosting (no Node there): speaks the same /v1/push as
 * server/sync-server.js, so a shop PC only needs this site's address and its branch key
 * (Settings → This PC → Online sync). Keys: `php artisan pos:sync-key ST`.
 */
class SyncController extends Controller
{
    public function health(): JsonResponse
    {
        return response()->json(['ok' => true]);
    }

    public function push(Request $request): JsonResponse
    {
        $key = (string) $request->bearerToken();
        $branch = $key === '' ? null : DB::table('sync_branches')->where('key_hash', hash('sha256', $key))->first();
        if (! $branch) {
            return response()->json(['error' => 'This key is not a branch key'], 401);
        }
        $body = $this->body($request);
        if (! is_array($body)) {
            return response()->json(['error' => 'bad request'], 400);
        }
        if (($body['code'] ?? null) !== $branch->code) {
            return response()->json(['error' => "This key belongs to branch {$branch->code}, not ".(string) ($body['code'] ?? '')], 403);
        }
        set_time_limit(300);

        return Cache::lock('pos-sync-'.$branch->code, 300)->block(30, function () use ($branch, $body): JsonResponse {
            $branch = DB::table('sync_branches')->where('code', $branch->code)->first();
            $rows = $body['rows'] ?? [];
            if (! is_array($rows)) {
                return response()->json(['error' => 'bad row'], 400);
            }
            $epoch = (int) $branch->epoch;
            if (! empty($body['reset'])) {
                if (! is_array($body['schema'] ?? null) || ! is_string($body['schemaSig'] ?? null)) {
                    return response()->json(['error' => 'schema missing'], 400);
                }
                BranchStore::reset($branch->code, $body['schema'], (int) ($body['schemaVersion'] ?? 0));
                $epoch++;
                DB::table('sync_branches')->where('code', $branch->code)->update([
                    'epoch' => $epoch,
                    'schema_sig' => $body['schemaSig'],
                    'schema_version' => (int) ($body['schemaVersion'] ?? 0),
                    'rows' => 0,
                ]);
            } elseif ($epoch === 0 || $epoch !== (int) ($body['epoch'] ?? -1) || $branch->schema_sig !== ($body['schemaSig'] ?? null)
                || ! is_file(BranchStore::file($branch->code))) {
                return response()->json(['reset' => true]);
            }
            try {
                BranchStore::apply($branch->code, $rows);
            } catch (\RuntimeException) {
                return response()->json(['error' => 'bad row'], 400);
            }
            DB::table('sync_branches')->where('code', $branch->code)->update([
                'info' => json_encode($body['info'] ?? []),
                'last_seen' => now(),
                'rows' => DB::raw('`rows` + '.count($rows)),
                'updated_at' => now(),
            ]);

            return response()->json(['ok' => true, 'epoch' => $epoch, 'received' => count($rows)]);
        });
    }

    /** The PCs send gzip. */
    private function body(Request $request): mixed
    {
        $raw = $request->getContent();
        if (str_contains(strtolower((string) $request->header('Content-Encoding')), 'gzip')) {
            $raw = @gzdecode($raw);
            if ($raw === false) {
                return null;
            }
        }

        return json_decode($raw, true);
    }
}
