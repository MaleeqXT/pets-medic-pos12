<?php

return [
    'branch_token' => env('POS_BRANCH_TOKEN'),
    'practice_port' => (int) env('POS_PRACTICE_PORT', 5190),
    // the MySQL copy of practice books, apart from the real ones (made when first needed)
    'practice_database' => env('POS_PRACTICE_DATABASE', env('POS_MYSQL_DATABASE', env('DB_DATABASE', 'laravel')).'_practice'),
    'live_port' => (int) env('POS_LIVE_PORT', 5180),
];
