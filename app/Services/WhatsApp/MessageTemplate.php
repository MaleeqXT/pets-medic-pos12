<?php

namespace App\Services\WhatsApp;

use Illuminate\Validation\ValidationException;

/**
 * The message as the owner writes it ({name}, {balance}, …) and as Meta wants it ({{1}}, {{2}}, …).
 * A message to a customer who has not just written to us must be a template Meta has approved.
 */
class MessageTemplate
{
    public const FIELDS = ['name', 'store', 'previous', 'new', 'paid', 'balance'];

    public const EXAMPLE = ['name' => 'Ahmed Ali', 'store' => 'The Pets Medic', 'previous' => '10,000', 'new' => '5,000', 'paid' => '3,000', 'balance' => '12,000'];

    public const DEFAULT = "Assalam-o-Alaikum {name},\n\nThis is a friendly reminder regarding your outstanding credit balance at {store}.\n\nYour Account Summary:\n\nPrevious Balance: Rs. {previous}\nNew Credit Purchases: Rs. {new}\nPayments Received: Rs. {paid}\n\nRemaining Balance: Rs. {balance}\n\nKindly clear your outstanding balance at your earliest convenience.\n\nThank you for shopping with us!";

    /** @return list<string> the fields in the order they stand in the message */
    public static function fields(string $message): array
    {
        preg_match_all('/\{(\w+)\}/', $message, $m);

        return $m[1];
    }

    /** Refuses what cannot be filled in and, for Meta, what Meta would refuse, in plain words. */
    public static function check(string $message, bool $forMeta = true): void
    {
        $refuse = fn (string $why) => throw ValidationException::withMessages(['message' => $why]);
        $text = trim($message);
        if ($unknown = array_diff(self::fields($text), self::FIELDS)) {
            $refuse('{'.reset($unknown).'} is not known. Use: {'.implode('}, {', self::FIELDS).'}.');
        }
        if (! in_array('balance', self::fields($text), true)) {
            $refuse('The message must say how much is owed: add {balance}.');
        }
        if ($forMeta && preg_match('/\A\W*\{\w+\}|\{\w+\}\W*\z/u', $text) === 1) {
            $refuse('WhatsApp does not allow a message to begin or end with a name or an amount. Add a word before or after it.');
        }
        if ($forMeta && preg_match('/\}\s*\{/', $text) === 1) {
            $refuse('Put a word between two fields that stand next to each other.');
        }
        if (preg_match('/[{}]/', preg_replace('/\{\w+\}/', '', $text)) === 1) {
            $refuse('A { or } is left over in the message.');
        }
        if (mb_strlen($text) > 1000) {
            $refuse('The message is too long (1,000 letters at most).');
        }
    }

    /** {name} … {balance} → {{1}} … {{2}} */
    public static function forMeta(string $message): string
    {
        $n = 0;

        return preg_replace_callback('/\{\w+\}/', function () use (&$n): string {
            return '{{'.(++$n).'}}';
        }, trim($message));
    }

    /** Meta's text of a template made by hand: {{1}}–{{6}} are name, store, previous, new, paid, balance. */
    public static function fromMeta(string $body): ?string
    {
        $bad = false;
        $text = preg_replace_callback('/\{\{(\w+)\}\}/', function (array $m) use (&$bad): string {
            $field = self::FIELDS[(int) $m[1] - 1] ?? null;
            $bad = $bad || $field === null;

            return '{'.$field.'}';
        }, $body);

        return $bad ? null : $text;
    }

    /** @param array<string, string> $values @return list<string> */
    public static function values(string $message, array $values): array
    {
        // Meta refuses line breaks, tabs and runs of spaces inside a value
        return array_map(fn (string $f): string => trim(preg_replace('/\s+/u', ' ', $values[$f] ?? '')) ?: '-', self::fields($message));
    }
}
