<?php

namespace App\Jobs;

use App\Models\WhatsappReminderLog;
use App\Services\WhatsApp\ReminderService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Throwable;

class SendWhatsappReminder implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    // ReminderService counts the tries of the message itself and says when to stop
    public int $tries = 20;

    public int $maxExceptions = 1;

    public int $timeout = 40;

    public function __construct(public int $logId) {}

    public function handle(): void
    {
        $wait = ReminderService::deliver($this->logId);
        if ($wait !== null) {
            $this->release($wait);
        }
    }

    public function failed(?Throwable $e): void
    {
        WhatsappReminderLog::query()->whereKey($this->logId)->whereIn('status', ['pending', 'sending'])
            ->update(['status' => 'failed', 'error_message' => 'Something went wrong while sending. See storage/logs.']);
    }
}
