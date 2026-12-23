<?php

// WhatsApp autobot (owner, 2026-12-23). Keys come from .env only: never from the database, never to
// the browser. Khosa Traders may send from a number of its own (WHATSAPP_KT_*); without one it uses
// the common number.
$account = fn (string $prefix): array => [
    'token' => env($prefix.'ACCESS_TOKEN') ?: env('WHATSAPP_ACCESS_TOKEN'),
    'phone_number_id' => env($prefix.'PHONE_NUMBER_ID') ?: env('WHATSAPP_PHONE_NUMBER_ID'),
    'business_account_id' => env($prefix.'BUSINESS_ACCOUNT_ID') ?: env('WHATSAPP_BUSINESS_ACCOUNT_ID'),
];

return [
    'version' => env('WHATSAPP_API_VERSION') ?: 'v27.0',
    // another address only for trying the panel against a stand-in
    'base_url' => env('WHATSAPP_BASE_URL') ?: 'https://graph.facebook.com',
    'accounts' => [
        'pets_medic' => $account('WHATSAPP_'),
        'khosa_traders' => $account('WHATSAPP_KT_'),
    ],
    // delivery reports (only where this site has a public https address)
    'app_secret' => env('WHATSAPP_APP_SECRET'),
    'verify_token' => env('WHATSAPP_VERIFY_TOKEN'),
    'timezone' => env('WHATSAPP_TIMEZONE') ?: 'Asia/Karachi',
    'queue' => env('WHATSAPP_QUEUE_CONNECTION') ?: 'database',
    // a branch's books older than this may miss a payment: no automatic message goes from them
    'stale_days' => 3,
];
