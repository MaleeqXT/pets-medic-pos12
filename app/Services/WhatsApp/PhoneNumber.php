<?php

namespace App\Services\WhatsApp;

class PhoneNumber
{
    /** 0300-1234567, +92 300 1234567, 3001234567 → 923001234567; null when it cannot be a mobile. */
    public static function normalize(?string $raw, string $country = '92'): ?string
    {
        $n = preg_replace('/\D+/', '', (string) $raw);
        if (str_starts_with($n, '00')) {
            $n = substr($n, 2);
        } elseif (str_starts_with($n, '0')) {
            $n = $country.substr($n, 1);
        } elseif (! str_starts_with($n, $country) && strlen($n) <= 10) {
            $n = $country.$n;
        }
        // Retail Plus wrote 920000000000 where the number was not known
        if (preg_match('/(\d)\1{6,}\z/', $n) === 1) {
            return null;
        }
        $ok = str_starts_with($n, '92') ? '/\A923\d{9}\z/' : '/\A[1-9]\d{9,14}\z/';

        return preg_match($ok, $n) === 1 ? $n : null;
    }
}
