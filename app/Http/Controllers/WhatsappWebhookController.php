<?php

namespace App\Http\Controllers;

use App\Models\WhatsappReminderLog;
use App\Models\WhatsappSetting;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/** Meta tells here what became of each message: sent, delivered, read or failed. */
class WhatsappWebhookController extends Controller
{
    public function verify(Request $request): Response
    {
        $token = (string) config('whatsapp.verify_token');
        abort_unless($token !== '' && $request->query('hub_mode') === 'subscribe' && hash_equals($token, (string) $request->query('hub_verify_token')), 403);

        return response((string) $request->query('hub_challenge'))->header('Content-Type', 'text/plain');
    }

    public function receive(Request $request): Response
    {
        $secret = (string) config('whatsapp.app_secret');
        $signed = 'sha256='.hash_hmac('sha256', $request->getContent(), $secret);
        abort_unless($secret !== '' && hash_equals($signed, (string) $request->header('X-Hub-Signature-256')), 403);

        foreach ((array) $request->input('entry') as $entry) {
            foreach ((array) ($entry['changes'] ?? []) as $change) {
                foreach ((array) ($change['value']['statuses'] ?? []) as $s) {
                    $this->status((array) $s);
                }
                if (($change['field'] ?? '') === 'message_template_status_update') {
                    WhatsappSetting::query()->where('template_name', $change['value']['message_template_name'] ?? '')
                        ->update(['template_status' => strtoupper((string) ($change['value']['event'] ?? 'UNKNOWN'))]);
                }
            }
        }

        return response('ok');
    }

    /** News can come twice or late: a message only ever moves forward. */
    private function status(array $s): void
    {
        $log = fn () => WhatsappReminderLog::query()->where('whatsapp_message_id', (string) ($s['id'] ?? '-'));
        $at = now()->setTimestamp((int) ($s['timestamp'] ?? now()->getTimestamp()));
        match ($s['status'] ?? '') {
            'delivered' => $log()->where('status', 'sent')->update(['status' => 'delivered', 'delivered_at' => $at]),
            'read' => $log()->whereIn('status', ['sent', 'delivered'])->update(['status' => 'read']),
            'failed' => $log()->where('status', 'sent')->update([
                'status' => 'failed',
                'error_message' => mb_substr('Not delivered: '.($s['errors'][0]['error_data']['details'] ?? $s['errors'][0]['title'] ?? 'no reason given'), 0, 500),
            ]),
            default => null,
        };
    }
}
