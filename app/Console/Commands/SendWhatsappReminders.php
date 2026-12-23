<?php

namespace App\Console\Commands;

use App\Models\WhatsappSetting;
use App\Services\WhatsApp\ReminderService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Cache;

class SendWhatsappReminders extends Command
{
    protected $signature = 'whatsapp:reminders';

    protected $description = 'Queue the WhatsApp credit reminders whose day and time have come';

    public function handle(): int
    {
        Cache::forever('whatsapp-sender-seen', now()->getTimestamp()); // the panel shows it is alive
        ReminderService::tidy();
        foreach (WhatsappSetting::query()->where('enabled', true)->get() as $setting) {
            try {
                $this->info("{$setting->business}: ".ReminderService::runAutomatic($setting).' queued');
            } catch (\Throwable $e) {
                report($e); // one business must not stop the other
            }
        }

        return self::SUCCESS;
    }
}
