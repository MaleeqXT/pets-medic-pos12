<?php

return [
    'branch_token' => env('POS_BRANCH_TOKEN'),
    'practice_port' => (int) env('POS_PRACTICE_PORT', 5190),
    'live_port' => (int) env('POS_LIVE_PORT', 5180),
];
