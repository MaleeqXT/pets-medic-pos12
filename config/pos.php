<?php

return [
    'branch_token' => env('POS_BRANCH_TOKEN'),
    'practice_port' => (int) env('POS_PRACTICE_PORT', 5190),
    // the MySQL copy of practice books, apart from the real ones (made when first needed)
    'practice_database' => env('POS_PRACTICE_DATABASE', env('POS_MYSQL_DATABASE', env('DB_DATABASE', 'laravel')).'_practice'),
    'live_port' => (int) env('POS_LIVE_PORT', 5180),
    // the online head office's https address (server/README.md); empty on a shop PC
    'public_url' => env('POS_PUBLIC_URL'),
    // false: `php artisan serve` starts Laravel only (Start Pets Medic.cmd runs the real books)
    // books received over online sync when this site is the sync server (shared hosting, SyncController)
    // true on shared hosting: no POS screens here, only online sync and the Claude connector
    'hosted' => (bool) env('POS_HOSTED', false),
    'branch_store' => env('POS_BRANCH_STORE', storage_path('app/pos-branches')),
    'practice' => (bool) env('POS_PRACTICE', true),
];
