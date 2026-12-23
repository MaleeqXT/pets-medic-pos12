<?php

namespace App\Models;

use App\Mcp\PosReader;
use App\Services\WhatsApp\MessageTemplate;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Model;

/** The autobot of one business: when it sends, and what it says. */
class WhatsappSetting extends Model
{
    /** A PC that was off on the day still sends when it is opened within this many days. */
    public const CATCH_UP_DAYS = 3;

    protected $guarded = [];

    protected $casts = [
        'enabled' => 'boolean',
        'enabled_since' => 'datetime',
        'send_day' => 'integer',
        'weekday' => 'integer',
        'dates' => 'array',
    ];

    public static function for(string $business): self
    {
        return self::query()->firstOrCreate(['business' => $business], [
            'store_name' => PosReader::businessName($business),
            'message' => MessageTemplate::DEFAULT,
        ])->refresh();
    }

    /** The owner sends from the shop's own WhatsApp: nothing goes out by itself. */
    public function free(): bool
    {
        return $this->mode !== 'api';
    }

    public static function now(): CarbonImmutable
    {
        return CarbonImmutable::now(config('whatsapp.timezone'));
    }

    private function sendsOn(CarbonImmutable $day): bool
    {
        return match ($this->frequency) {
            'weekly' => $day->dayOfWeekIso === $this->weekday,
            default => $day->day === min($this->send_day, $day->daysInMonth),
        };
    }

    /** Dates chosen one by one, each with its own time (2026-12-25 11:00), earliest first. */
    private function chosen(): array
    {
        return collect($this->dates ?? [])->sort()->map(fn (string $d): CarbonImmutable => CarbonImmutable::parse($d, config('whatsapp.timezone')))->values()->all();
    }

    private function at(CarbonImmutable $day): CarbonImmutable
    {
        return $day->setTimeFromTimeString($this->send_time);
    }

    /** The sending time that has come and is still fresh, or null. */
    public function due(?CarbonImmutable $now = null): ?CarbonImmutable
    {
        $now ??= self::now();
        if ($this->frequency === 'dates') {
            $at = collect($this->chosen())->last(fn (CarbonImmutable $d): bool => $d <= $now && $d >= $now->subDays(self::CATCH_UP_DAYS)->startOfDay());

            return $at && $this->enabled_since !== null && $at < $this->enabled_since ? null : $at;
        }
        for ($back = 0; $back <= self::CATCH_UP_DAYS; $back++) {
            $at = $this->at($now->subDays($back));
            if ($this->sendsOn($at) && $at <= $now) {
                // switched on (or changed) after that time: wait for the next one
                return $this->enabled_since !== null && $at < $this->enabled_since ? null : $at;
            }
        }

        return null;
    }

    public function next(?CarbonImmutable $now = null): ?CarbonImmutable
    {
        $now ??= self::now();
        if ($this->frequency === 'dates') {
            return collect($this->chosen())->first(fn (CarbonImmutable $d): bool => $d > $now);
        }
        for ($on = 0; $on <= 366; $on++) {
            $at = $this->at($now->addDays($on));
            if ($this->sendsOn($at) && $at > $now) {
                return $at;
            }
        }

        return null;
    }

    /** One reminder per customer in this period: a month for monthly, a day for weekly, else each date chosen. */
    public function periodKey(CarbonImmutable $at): string
    {
        return $at->format(['monthly' => 'Y-m', 'weekly' => 'Y-m-d'][$this->frequency] ?? 'Y-m-d H:i');
    }
}
