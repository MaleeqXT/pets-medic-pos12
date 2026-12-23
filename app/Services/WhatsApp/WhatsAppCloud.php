<?php

namespace App\Services\WhatsApp;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/** Meta's WhatsApp Cloud API for one business. The access token never leaves this class. */
class WhatsAppCloud
{
    /** Meta's codes for "busy, try later". */
    private const TEMPORARY = [1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004];

    private const WORDS = [
        10 => 'The WhatsApp key has no permission for this. Make a key with whatsapp_business_messaging and whatsapp_business_management.',
        131026 => 'This number is not on WhatsApp, or cannot receive messages.',
        131030 => 'This is a Meta test number: add the receiver to the allowed list first.',
        131042 => 'Meta could not take payment: check the billing of the WhatsApp Business account.',
        131048 => 'Meta has limited this number because messages were reported as spam.',
        131049 => 'WhatsApp did not deliver this one to protect the customer from too many messages. Try again tomorrow.',
        131050 => 'The customer has stopped messages from this number.',
        132000 => 'The message at Meta has a different number of fields. Send the message for approval again.',
        132001 => 'Meta does not have this message yet, or has not approved it in this language.',
        132007 => 'Meta refused the message: it breaks a WhatsApp policy.',
        132015 => 'Meta has paused this message because of low quality.',
        132016 => 'Meta has switched this message off. Write a new one and send it for approval.',
    ];

    /** @param array{token: ?string, phone_number_id: ?string, business_account_id: ?string} $account */
    public function __construct(private array $account) {}

    public static function for(string $business): self
    {
        return new self(config("whatsapp.accounts.{$business}"));
    }

    /** @return list<string> the .env lines still empty */
    public function missing(): array
    {
        return array_keys(array_filter([
            'WHATSAPP_ACCESS_TOKEN' => blank($this->account['token']),
            'WHATSAPP_PHONE_NUMBER_ID' => blank($this->account['phone_number_id']),
            'WHATSAPP_BUSINESS_ACCOUNT_ID' => blank($this->account['business_account_id']),
        ]));
    }

    /** Sends an approved template and gives back the message id. Accepted is not yet delivered. */
    public function sendTemplate(string $to, string $name, string $language, array $values = []): string
    {
        $template = ['name' => $name, 'language' => ['code' => $language]];
        if ($values !== []) {
            $template['components'] = [['type' => 'body', 'parameters' => array_map(fn (string $v): array => ['type' => 'text', 'text' => $v], $values)]];
        }
        $answer = $this->call('POST', $this->account['phone_number_id'].'/messages', [
            'messaging_product' => 'whatsapp',
            'recipient_type' => 'individual',
            'to' => $to,
            'type' => 'template',
            'template' => $template,
        ]);
        $id = $answer->json('messages.0.id');
        if (! is_string($id) || $id === '') {
            throw new WhatsAppException('WhatsApp gave no message number, so it is not known if this was sent.');
        }

        return $id;
    }

    /** @return array{number: ?string, name: ?string, quality: ?string} */
    public function connection(): array
    {
        $a = $this->call('GET', (string) $this->account['phone_number_id'], ['fields' => 'display_phone_number,verified_name,quality_rating']);

        return ['number' => $a->json('display_phone_number'), 'name' => $a->json('verified_name'), 'quality' => $a->json('quality_rating')];
    }

    /** Asks Meta to approve a message; the answer comes within minutes to a day. */
    public function submitTemplate(string $name, string $language, string $message): string
    {
        $fields = MessageTemplate::fields($message);
        $a = $this->call('POST', $this->account['business_account_id'].'/message_templates', [
            'name' => $name,
            'language' => $language,
            'category' => 'UTILITY',
            'components' => [[
                'type' => 'BODY',
                'text' => MessageTemplate::forMeta($message),
                'example' => ['body_text' => [array_map(fn (string $f): string => MessageTemplate::EXAMPLE[$f], $fields)]],
            ]],
        ]);

        return strtoupper((string) ($a->json('status') ?: 'PENDING'));
    }

    /** @return array{status: string, body: string, note: ?string}|null */
    public function template(string $name, string $language): ?array
    {
        $a = $this->call('GET', $this->account['business_account_id'].'/message_templates', ['name' => $name, 'fields' => 'name,language,status,components,rejected_reason', 'limit' => 50]);
        foreach ($a->json('data') ?? [] as $t) {
            // Meta looks for the words in a name, so others can be in the list too
            if (($t['name'] ?? '') === $name && ($t['language'] ?? '') === $language) {
                $body = collect($t['components'] ?? [])->first(fn ($c): bool => strtoupper($c['type'] ?? '') === 'BODY')['text'] ?? '';
                $why = $t['rejected_reason'] ?? null;

                return ['status' => strtoupper($t['status'] ?? 'UNKNOWN'), 'body' => $body, 'note' => in_array($why, [null, '', 'NONE'], true) ? null : $why];
            }
        }

        return null;
    }

    private function call(string $method, string $path, array $data): Response
    {
        if ($missing = $this->missing()) {
            throw new WhatsAppException('WhatsApp is not connected yet. Missing in .env: '.implode(', ', $missing).'.');
        }
        $url = config('whatsapp.base_url').'/'.config('whatsapp.version').'/'.$path;
        try {
            $http = Http::withToken($this->account['token'])->acceptJson()->connectTimeout(5)->timeout(8);
            $answer = $method === 'GET' ? $http->get($url, $data) : $http->asJson()->post($url, $data);
        } catch (ConnectionException $e) {
            // cut off while waiting for the answer: it may have gone, so it is not sent again by itself
            if ($method === 'POST' && preg_match('/Operation timed out|cURL error (52|55|56)\b/', $e->getMessage()) === 1) {
                throw new WhatsAppException('The internet dropped while sending, so it is not known if this one went. Check with the customer before sending again.');
            }
            throw new WhatsAppException('No internet, or WhatsApp did not answer.', true);
        }
        if ($answer->successful()) {
            return $answer;
        }
        $code = (int) $answer->json('error.code');
        $temporary = in_array($code, self::TEMPORARY, true) || $answer->status() === 429 || $answer->serverError();
        // only what Meta said, never the request: that holds the key
        Log::warning('WhatsApp refused', ['http' => $answer->status(), 'code' => $code, 'subcode' => $answer->json('error.error_subcode'), 'trace' => $answer->json('error.fbtrace_id')]);
        $said = $answer->json('error.error_user_msg') ?: $answer->json('error.error_data.details') ?: $answer->json('error.message');
        $words = match (true) {
            $temporary => 'WhatsApp is busy.',
            in_array($code, [0, 190], true) || $answer->status() === 401 => 'The WhatsApp key is wrong or has expired. Put a new WHATSAPP_ACCESS_TOKEN in .env.',
            $code >= 200 && $code <= 299 => self::WORDS[10],
            default => self::WORDS[$code] ?? mb_substr('WhatsApp said: '.($said ?: 'error '.$answer->status()), 0, 300),
        };

        throw new WhatsAppException($words, $temporary, $code ?: null);
    }
}
