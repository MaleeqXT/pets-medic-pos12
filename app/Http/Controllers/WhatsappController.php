<?php

namespace App\Http\Controllers;

use App\Http\Requests\WhatsappSettingsRequest;
use App\Models\User;
use App\Models\WhatsappContact;
use App\Models\WhatsappReminderLog;
use App\Models\WhatsappSetting;
use App\Services\WhatsApp\CreditCustomers;
use App\Services\WhatsApp\MessageTemplate;
use App\Services\WhatsApp\PhoneNumber;
use App\Services\WhatsApp\ReminderService;
use App\Services\WhatsApp\WhatsAppCloud;
use App\Services\WhatsApp\WhatsAppException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Validation\ValidationException;

/**
 * The WhatsApp autobot panel. The POS server calls it for the person signed in (db:whatsapp). Each
 * business has its own settings, message and customers; nobody reaches the other one's.
 */
class WhatsappController extends Controller
{
    public function show(Request $request, string $business): JsonResponse
    {
        $user = $this->actor($request, $business);
        $setting = WhatsappSetting::for($business);
        $now = WhatsappSetting::now();
        $books = $this->books($user);
        $consents = ReminderService::consents($business);
        $logs = WhatsappReminderLog::query()->where('business', $business)->whereIn('branch_code', array_column($books, 'code'));
        $last = (clone $logs)->whereIn('id', (clone $logs)->selectRaw('MAX(id)')->groupBy('branch_code', 'customer_id'))->get()
            ->toBase()->keyBy(fn (WhatsappReminderLog $l): string => $l->branch_code.':'.$l->customer_id);
        $went = (clone $logs)->whereNotNull('sent_at')->groupBy('branch_code', 'customer_id')->selectRaw('branch_code, customer_id, MAX(sent_at) AS at')->get()->toBase()
            ->mapWithKeys(fn ($r): array => [$r->branch_code.':'.$r->customer_id => $r->at]);

        $old = ReminderService::stale($books, $now);
        $free = $setting->free();
        // the set day has come: who has not been sent a message since
        $due = $free && $setting->enabled ? $setting->due($now) : null;
        $customers = array_map(function (array $c) use ($setting, $consents, $last, $went, $old, $free, $due): array {
            $agreed = ReminderService::agreed($c, $consents);
            $log = $last->only($c['accounts'])->sortBy('id')->last();
            $sent = $went->only($c['accounts'])->max();

            return $c + [
                'phone' => PhoneNumber::normalize($c['phone_raw'], $setting->country_code),
                'consent' => $agreed,
                'stops' => $stops = ReminderService::hindrance($c, $setting, $free || $agreed),
                'due' => $due !== null && $stops === null && (! $sent || \Carbon\CarbonImmutable::parse($sent) < $due),
                'old' => ReminderService::fromOld($c, $old),
                'last' => $log ? $this->log($log) : null,
                'last_sent' => $sent ? $this->time($sent) : null,
            ];
        }, CreditCustomers::all($books, $business, $now, $setting->country_code));
        $month = (clone $logs)->where('billing_period', $now->format('Y-m'))->selectRaw('status, COUNT(*) AS n')->groupBy('status')->pluck('n', 'status');
        $owing = array_filter($customers, fn (array $c): bool => $c['balance'] >= 1);
        $seen = Cache::get('whatsapp-sender-seen');

        return $this->json([
            'settings' => $setting->only(['mode', 'enabled', 'frequency', 'send_day', 'weekday', 'dates', 'send_time', 'store_name', 'country_code', 'language', 'message', 'template_name', 'template_message', 'template_status', 'template_note']),
            'next' => $setting->enabled ? $setting->next($now)?->format('Y-m-d H:i') : null,
            'missing' => WhatsAppCloud::for($business)->missing(),
            'not_ready' => $free ? null : ReminderService::ready($setting),
            'due' => $due?->format('Y-m-d H:i'),
            'sender_on' => $seen !== null && $seen > now()->subMinutes(5)->getTimestamp(),
            'receipts' => filled(config('whatsapp.app_secret')) && filled(config('whatsapp.verify_token')),
            'fields' => MessageTemplate::FIELDS,
            'totals' => [
                'customers' => count($customers),
                'owing' => count($owing),
                'outstanding' => round(array_sum(array_column($owing, 'balance')), 2),
                'sent' => ($month['sent'] ?? 0) + ($month['delivered'] ?? 0) + ($month['read'] ?? 0),
                'delivered' => ($month['delivered'] ?? 0) + ($month['read'] ?? 0),
                'failed' => $month['failed'] ?? 0,
                'waiting' => ($month['pending'] ?? 0) + ($month['sending'] ?? 0),
            ],
            'books' => array_map(fn (array $b): array => [
                'code' => $b['code'], 'name' => $b['name'],
                'as_of' => $this->time($b['as_of']),
                'stale' => in_array($b['code'], $old, true),
            ], $books),
            'month' => $now->format('Y-m'),
            'customers' => $customers,
        ]);
    }

    public function saveSettings(WhatsappSettingsRequest $request, string $business): JsonResponse
    {
        $this->actor($request, $business);
        $setting = WhatsappSetting::for($business);
        $data = $request->validated();
        $data['template_name'] ??= null;
        $data['dates'] = array_values(array_unique($data['dates']));
        sort($data['dates']);
        $setting->fill($data);
        if ($setting->isDirty(['template_name', 'language'])) {
            // another message at Meta: its text and approval are read again (Check)
            $setting->fill(['template_status' => null, 'template_message' => null, 'template_note' => null]);
        }
        if ($setting->enabled && ($setting->isDirty(['mode', 'enabled', 'frequency', 'send_day', 'weekday', 'dates', 'send_time']) || ! $setting->enabled_since)) {
            $setting->enabled_since = now();
        }
        $setting->save();

        return $this->json(['next' => $setting->enabled ? $setting->next()?->format('Y-m-d H:i') : null]);
    }

    /** Is it the set day of the free way, and for how many customers? Asked now and then by the dashboard. */
    public function due(Request $request, string $business): JsonResponse
    {
        $this->actor($request, $business);
        $setting = WhatsappSetting::for($business);
        if (! $setting->free() || ! $setting->enabled || $setting->due() === null) {
            return $this->json(['left' => 0]);
        }
        $all = $this->show($request, $business)->getData(true);

        return $this->json(['left' => count(array_filter($all['customers'], fn (array $c): bool => $c['due'])), 'at' => $all['due']]);
    }

    /** The person sent this one from the shop's own WhatsApp. */
    public function byHand(Request $request, string $business): JsonResponse
    {
        $user = $this->actor($request, $business);
        $data = $request->validate($this->customerRules());
        $setting = WhatsappSetting::for($business);
        $sent = $this->chosen($user, $business, $data['customers']);
        foreach ($sent as $c) {
            ReminderService::byHand($setting, $c, $user);
        }

        return $sent ? $this->json(['changed' => count($sent)]) : $this->refuse('That customer is not in the books here.');
    }

    /** One customer, or everyone who has a number: they agreed (or no longer agree) to messages. */
    public function consent(Request $request, string $business): JsonResponse
    {
        $user = $this->actor($request, $business);
        $data = $request->validate(['consent' => ['required', 'boolean']] + $this->customerRules());
        $changed = 0;
        foreach ($this->chosen($user, $business, $data['customers']) as $c) {
            foreach ($c['accounts'] as $account) {
                [$branch, $id] = explode(':', $account);
                WhatsappContact::query()->updateOrCreate(
                    ['business' => $business, 'branch_code' => $branch, 'party_id' => (int) $id],
                    ['consent' => $data['consent'], 'consent_at' => now(), 'consent_by' => $user->id],
                );
            }
            $changed++;
        }

        return $this->json(['changed' => $changed]);
    }

    public function send(Request $request, string $business): JsonResponse
    {
        $user = $this->actor($request, $business);
        $data = $request->validate($this->customerRules());
        $setting = WhatsappSetting::for($business);
        if ($why = $setting->free() ? 'The free way is on: send from your own WhatsApp.' : ReminderService::ready($setting)) {
            $this->refuse($why);
        }

        // one at a time, so two clicks cannot send two messages
        return Cache::lock("whatsapp-send-{$business}", 30)->block(8, function () use ($user, $business, $data, $setting): JsonResponse {
            $consents = ReminderService::consents($business);
            $queued = 0;
            $left = [];
            foreach ($this->chosen($user, $business, $data['customers']) as $c) {
                $why = ReminderService::hindrance($c, $setting, ReminderService::agreed($c, $consents));
                $why ??= WhatsappReminderLog::query()->where('business', $business)->where($this->accounts($c['accounts']))
                    ->where(fn ($q) => $q->whereIn('status', ['pending', 'sending'])->orWhere('sent_at', '>', now()->subMinutes(10)))
                    ->exists() ? 'A reminder went, or is going, just now.' : null;
                if ($why !== null) {
                    $left[] = $c['name'].': '.$why;

                    continue;
                }
                ReminderService::manual($setting, $c, $user);
                $queued++;
            }
            if ($queued === 0) {
                $this->refuse($left[0] ?? 'Choose a customer.');
            }

            return $this->json(['queued' => $queued, 'left' => $left]);
        });
    }

    public function retry(Request $request, string $business): JsonResponse
    {
        $user = $this->actor($request, $business);
        $data = $request->validate(['log' => ['nullable', 'integer']]);
        $failed = WhatsappReminderLog::query()->where('business', $business)->where('status', 'failed')
            ->whereIn('branch_code', array_column($this->books($user), 'code'))
            ->when($data['log'] ?? null, fn ($q, $id) => $q->whereKey($id), fn ($q) => $q->where('billing_period', WhatsappSetting::now()->format('Y-m')))
            ->orderBy('id')->get()
            // someone who got a later message does not need this one again
            ->reject(fn (WhatsappReminderLog $l): bool => WhatsappReminderLog::query()->where(['business' => $business, 'branch_code' => $l->branch_code, 'customer_id' => $l->customer_id])
                ->where('id', '>', $l->id)->whereIn('status', ['pending', 'sending', ...WhatsappReminderLog::WENT])->exists());
        $n = 0;
        foreach ($failed as $log) {
            $n += ReminderService::retry($log, $n) ? 1 : 0;
        }

        return $n ? $this->json(['queued' => $n]) : $this->refuse('There is nothing to send again.');
    }

    public function history(Request $request, string $business): JsonResponse
    {
        $user = $this->actor($request, $business);
        $data = $request->validate(['branch' => ['required', 'string'], 'party_id' => ['required', 'integer']]);
        $c = $this->chosen($user, $business, [$data])[0] ?? $this->refuse('That customer is not in the books here.');

        return $this->json(['logs' => WhatsappReminderLog::query()->with('sender')->where('business', $business)->where($this->accounts($c['accounts']))
            ->latest('id')->limit(100)->get()->map(fn (WhatsappReminderLog $l): array => $this->log($l))]);
    }

    /** Is the key good, and what does Meta say about the message? */
    public function check(Request $request, string $business): JsonResponse
    {
        $this->actor($request, $business);
        $setting = WhatsappSetting::for($business);

        return $this->ask(function (WhatsAppCloud $cloud) use ($setting): array {
            $connection = $cloud->connection();
            if (filled($setting->template_name)) {
                $t = $cloud->template($setting->template_name, $setting->language);
                $text = $t ? ($setting->template_message && MessageTemplate::forMeta($setting->template_message) === $t['body'] ? $setting->template_message : MessageTemplate::fromMeta($t['body'])) : null;
                $setting->update($t === null
                    ? ['template_status' => 'NOT_FOUND', 'template_note' => 'Meta has no message with this name and language.']
                    : ($text === null
                        ? ['template_status' => 'UNUSABLE', 'template_note' => 'This message has other fields than name, store, previous, new, paid, balance.']
                        : ['template_status' => $t['status'], 'template_message' => $text, 'template_note' => $t['note']]));
            }

            return $connection + ['template_status' => $setting->template_status, 'template_note' => $setting->template_note];
        }, $business);
    }

    /** Sends the message as written in the panel to Meta for approval, under a new name. */
    public function submit(Request $request, string $business): JsonResponse
    {
        $this->actor($request, $business);
        $setting = WhatsappSetting::for($business);
        MessageTemplate::check($setting->message);
        $name = ($business === 'khosa_traders' ? 'kt' : 'pm').'_credit_reminder_'.WhatsappSetting::now()->format('ymd_His');

        return $this->ask(function (WhatsAppCloud $cloud) use ($setting, $name): array {
            $status = $cloud->submitTemplate($name, $setting->language, $setting->message);
            $setting->update(['template_name' => $name, 'template_message' => trim($setting->message), 'template_status' => $status, 'template_note' => null]);

            return ['template_name' => $name, 'template_status' => $status];
        }, $business);
    }

    public function test(Request $request, string $business): JsonResponse
    {
        $this->actor($request, $business);
        $setting = WhatsappSetting::for($business);
        $to = PhoneNumber::normalize($request->validate(['phone' => ['required', 'string', 'max:25']])['phone'], $setting->country_code)
            ?? $this->refuse('That is not a mobile number.');

        return $this->ask(function (WhatsAppCloud $cloud) use ($setting, $to): array {
            if ($setting->template_status === 'APPROVED') {
                $values = MessageTemplate::values($setting->template_message, ['store' => $setting->store_name] + MessageTemplate::EXAMPLE);
                $cloud->sendTemplate($to, $setting->template_name, $setting->language, $values);
            } else {
                $cloud->sendTemplate($to, 'hello_world', 'en_US'); // the sample every new WhatsApp account has
            }

            return ['to' => $to, 'own' => $setting->template_status === 'APPROVED'];
        }, $business);
    }

    private function ask(callable $work, string $business): JsonResponse
    {
        try {
            return $this->json($work(WhatsAppCloud::for($business)));
        } catch (WhatsAppException $e) {
            $this->refuse($e->getMessage());
        }
    }

    private function actor(Request $request, string $business): User
    {
        $user = $request->user();
        abort_unless($user->canPos('admin.whatsapp') && in_array($user->posBusiness(), [null, $business], true), 403, 'Your role does not allow this.');

        return $user;
    }

    /** This PC's books and the branches this person may see. */
    private function books(User $user): array
    {
        return array_values(array_filter(CreditCustomers::books(), fn (array $b): bool => $b['self'] || $user->seesBranches([$b['code']])));
    }

    private function customerRules(): array
    {
        return ['customers' => ['required', 'array', 'max:2000'], 'customers.*.branch' => ['required', 'string', 'max:12'], 'customers.*.party_id' => ['required', 'integer']];
    }

    /** The accounts asked for that really are customers of this business, with their figures now. */
    private function chosen(User $user, string $business, array $asked): array
    {
        $want = array_map(fn (array $c): string => $c['branch'].':'.$c['party_id'], $asked);
        $all = CreditCustomers::all($this->books($user), $business, WhatsappSetting::now(), WhatsappSetting::for($business)->country_code);

        return array_values(array_filter($all, fn (array $c): bool => array_intersect($c['accounts'], $want) !== []));
    }

    /** Where-clause for the reminders of any of these accounts (branch:number). */
    private function accounts(array $accounts): \Closure
    {
        return function ($q) use ($accounts): void {
            foreach ($accounts as $account) {
                [$branch, $id] = explode(':', $account);
                $q->orWhere(fn ($one) => $one->where('branch_code', $branch)->where('customer_id', (int) $id));
            }
        };
    }

    private function log(WhatsappReminderLog $l): array
    {
        return $l->only(['id', 'status', 'message_type', 'phone_number', 'billing_period', 'previous_balance', 'new_credit', 'payments_received', 'outstanding_balance', 'attempts', 'error_message'])
            + ['at' => $this->time($l->sent_at ?? $l->created_at), 'by' => $l->relationLoaded('sender') ? $l->sender?->name : null];
    }

    private function time(mixed $at): string
    {
        return \Carbon\CarbonImmutable::parse(is_int($at) ? "@{$at}" : $at)->setTimezone(config('whatsapp.timezone'))->format('Y-m-d H:i');
    }

    private function refuse(string $why): never
    {
        throw ValidationException::withMessages(['whatsapp' => $why]);
    }

    private function json(array $data): JsonResponse
    {
        return response()->json($data)->header('Cache-Control', 'no-store');
    }
}
