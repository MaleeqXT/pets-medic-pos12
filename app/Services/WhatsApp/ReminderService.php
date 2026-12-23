<?php

namespace App\Services\WhatsApp;

use App\Jobs\SendWhatsappReminder;
use App\Models\User;
use App\Models\WhatsappContact;
use App\Models\WhatsappReminderLog;
use App\Models\WhatsappSetting;
use Carbon\CarbonImmutable;

/**
 * Credit reminders. It only reads the books; what it keeps is its own log. A message goes only to a
 * customer who owes now, has a mobile number and agreed to messages, and everything is checked again
 * at the moment of sending, because a payment may have come in between.
 */
class ReminderService
{
    /** Less than one rupee is not worth a message. */
    private const LEAST = 1;

    public const MAX_ATTEMPTS = 5;

    /** Why this customer cannot get a message, or null. */
    public static function hindrance(array $customer, WhatsappSetting $setting, bool $consent): ?string
    {
        return match (true) {
            $customer['balance'] < self::LEAST => 'Nothing is owed.',
            PhoneNumber::normalize($customer['phone_raw'], $setting->country_code) === null => 'No WhatsApp number.',
            ! $consent => 'The customer has not agreed to messages.',
            default => null,
        };
    }

    public static function ready(WhatsappSetting $setting): ?string
    {
        if ($missing = WhatsAppCloud::for($setting->business)->missing()) {
            return 'WhatsApp is not connected yet. Missing in .env: '.implode(', ', $missing).'.';
        }

        return $setting->template_status === 'APPROVED' ? null : 'The message is not approved by Meta yet.';
    }

    /** Everyone who agreed, by account (branch:number). */
    public static function consents(string $business): array
    {
        return WhatsappContact::query()->where('business', $business)->where('consent', true)->get()
            ->mapWithKeys(fn (WhatsappContact $c): array => [$c->branch_code.':'.$c->party_id => true])->all();
    }

    public static function agreed(array $customer, array $consents): bool
    {
        return array_intersect_key(array_flip($customer['accounts']), $consents) !== [];
    }

    /** The automatic day of one business. Run it as often as you like: nobody gets a second message. */
    public static function runAutomatic(WhatsappSetting $setting, ?CarbonImmutable $now = null): int
    {
        $now ??= WhatsappSetting::now();
        if ($setting->free() || ! $setting->enabled || ($at = $setting->due($now)) === null) {
            return 0;
        }
        $key = $setting->frequency.':'.$setting->periodKey($at);
        if ($setting->done_key === $key || self::ready($setting) !== null) {
            return 0;
        }
        $books = CreditCustomers::books();
        $old = self::stale($books, $now);
        $consents = self::consents($setting->business);
        $have = WhatsappReminderLog::query()->where('business', $setting->business)->where('auto_key', 'like', '%|'.$key)->get()
            ->mapWithKeys(fn (WhatsappReminderLog $l): array => [$l->branch_code.':'.$l->customer_id => true])->all();
        $made = 0;
        foreach (CreditCustomers::all($books, $setting->business, $now, $setting->country_code) as $c) {
            // old figures: this customer waits until that branch has sent its books
            if (self::fromOld($c, $old) || self::agreed($c, $have) || self::hindrance($c, $setting, self::agreed($c, $consents)) !== null) {
                continue;
            }
            $log = WhatsappReminderLog::query()->createOrFirst(
                ['auto_key' => implode('|', [$setting->business, $c['branch'], $c['party_id'], $key])],
                self::row($setting, $c, $now) + ['message_type' => 'automatic'],
            );
            if ($log->wasRecentlyCreated) {
                self::queue($log, $made++);
            }
        }
        if ($old === []) {
            $setting->update(['done_key' => $key]);
        }

        return $made;
    }

    /** Branches whose books here are too old to trust for an automatic message. @return list<string> */
    public static function stale(array $books, CarbonImmutable $now): array
    {
        $limit = $now->subDays(config('whatsapp.stale_days'))->getTimestamp();

        return array_column(array_filter($books, fn (array $b): bool => $b['as_of'] < $limit), 'code');
    }

    public static function fromOld(array $customer, array $old): bool
    {
        return array_intersect(array_map(fn (string $a): string => strtok($a, ':'), $customer['accounts']), $old) !== [];
    }

    public static function manual(WhatsappSetting $setting, array $customer, ?User $by): WhatsappReminderLog
    {
        $log = WhatsappReminderLog::query()->create(self::row($setting, $customer, WhatsappSetting::now()) + ['message_type' => 'manual', 'sent_by' => $by?->id]);
        self::queue($log);

        return $log;
    }

    /** A message the person sent from the shop's own WhatsApp, as they say. Kept for the history. */
    public static function byHand(WhatsappSetting $setting, array $customer, User $by): void
    {
        WhatsappReminderLog::query()->create(['status' => 'sent', 'sent_at' => now()] + self::row($setting, $customer, WhatsappSetting::now()) + ['message_type' => 'free', 'sent_by' => $by->id]);
    }

    public static function retry(WhatsappReminderLog $log, int $place = 0): bool
    {
        // only one of two clicks wins
        $won = WhatsappReminderLog::query()->whereKey($log->id)->where('status', 'failed')
            ->update(['status' => 'pending', 'attempts' => 0, 'error_message' => null, 'created_at' => now()]);
        if ($won) {
            self::queue($log, $place);
        }

        return (bool) $won;
    }

    private static function queue(WhatsappReminderLog $log, int $place = 0): void
    {
        // about one message a second, so Meta's limits are never near
        SendWhatsappReminder::dispatch($log->id)->onConnection(config('whatsapp.queue'))->onQueue('whatsapp')->delay($place ? now()->addSeconds($place) : null);
    }

    private static function row(WhatsappSetting $s, array $c, CarbonImmutable $now): array
    {
        return [
            'business' => $s->business,
            'branch_code' => $c['branch'],
            'customer_id' => $c['party_id'],
            'billing_period' => $now->format('Y-m'),
            'status' => 'pending',
        ] + self::figures($s, $c);
    }

    private static function figures(WhatsappSetting $s, array $c): array
    {
        return [
            'customer_name' => $c['name'],
            'phone_number' => PhoneNumber::normalize($c['phone_raw'], $s->country_code),
            'previous_balance' => $c['previous'],
            'new_credit' => $c['new_credit'],
            'payments_received' => $c['paid'],
            'outstanding_balance' => $c['balance'],
        ];
    }

    /** Sends one reminder. Returns the seconds to wait before trying again, or null when finished. */
    public static function deliver(int $logId): ?int
    {
        // whoever turns pending into sending sends it: two workers can never both do so
        if (! WhatsappReminderLog::query()->whereKey($logId)->where('status', 'pending')->increment('attempts', 1, ['status' => 'sending'])) {
            return null;
        }
        $log = WhatsappReminderLog::query()->findOrFail($logId);
        $end = function (string $status, ?string $why = null, array $more = []) use ($log): null {
            $log->update(['status' => $status, 'error_message' => $why === null ? null : mb_substr($why, 0, 500)] + $more);

            return null;
        };
        $setting = WhatsappSetting::for($log->business);
        $automatic = $log->message_type === 'automatic';
        if ($automatic && ($setting->free() || ! $setting->enabled)) {
            return $end('skipped', 'Automatic reminders were switched off.');
        }
        if ($log->created_at->lt(now()->subDays(WhatsappSetting::CATCH_UP_DAYS))) {
            return $end('skipped', 'Too old to send now.');
        }
        try {
            $account = $log->branch_code.':'.$log->customer_id;
            $c = collect(CreditCustomers::all(CreditCustomers::books(), $log->business, WhatsappSetting::now(), $setting->country_code))
                ->first(fn (array $c): bool => in_array($account, $c['accounts'], true));
            if ($c === null) {
                return $end('failed', 'The customer is not in the books any more.');
            }
            $log->fill(self::figures($setting, $c));
            if ($why = self::hindrance($c, $setting, self::agreed($c, self::consents($log->business)))) {
                return $end('skipped', $why);
            }
            if ($why = self::ready($setting)) {
                return $end('failed', $why);
            }
            $values = MessageTemplate::values($setting->template_message, self::words($setting, $c));
            $id = WhatsAppCloud::for($log->business)->sendTemplate($log->phone_number, $setting->template_name, $setting->language, $values);
        } catch (WhatsAppException $e) {
            if ($e->temporary && $log->attempts < self::MAX_ATTEMPTS) {
                $end('pending', $e->getMessage().' Trying again by itself.');

                return [60, 300, 900, 3600][$log->attempts - 1] ?? 3600;
            }

            return $end('failed', $e->getMessage());
        }

        return $end('sent', null, ['whatsapp_message_id' => $id, 'sent_at' => now()]);
    }

    /** @return array<string, string> */
    public static function words(WhatsappSetting $s, array $c): array
    {
        $rs = fn (float $n): string => number_format($n, abs($n - round($n)) < 0.005 ? 0 : 2);

        return ['name' => $c['name'], 'store' => $s->store_name, 'previous' => $rs($c['previous']), 'new' => $rs($c['new_credit']), 'paid' => $rs($c['paid']), 'balance' => $rs($c['balance'])];
    }

    /** A worker that was cut off in the middle: say so instead of leaving it "sending" for ever. */
    public static function tidy(): void
    {
        WhatsappReminderLog::query()->where('status', 'sending')->where('updated_at', '<', now()->subMinutes(10))
            ->update(['status' => 'failed', 'error_message' => 'The PC stopped while sending, so it is not known if this one went. Check with the customer before sending again.']);
    }
}
