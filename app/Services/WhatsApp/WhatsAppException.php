<?php

namespace App\Services\WhatsApp;

use RuntimeException;

/** WhatsApp said no. temporary = the same message may be tried again safely. */
class WhatsAppException extends RuntimeException
{
    public function __construct(string $message, public readonly bool $temporary = false, public readonly ?int $apiCode = null)
    {
        parent::__construct($message);
    }
}
