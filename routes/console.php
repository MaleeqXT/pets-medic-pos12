<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// WhatsApp autobot. One line keeps both going: `php artisan schedule:work` on a shop PC
// (Start Pets Medic.cmd), or the cron line `php artisan schedule:run` every minute on hosting.
Schedule::command('whatsapp:reminders')->everyMinute()->withoutOverlapping(10);
Schedule::command('queue:work', ['database', '--queue=whatsapp', '--stop-when-empty', '--max-time=50'])->everyMinute()->withoutOverlapping(10);
