<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Whether a customer agreed to WhatsApp messages. Nothing is sent without it. */
class WhatsappContact extends Model
{
    protected $guarded = [];

    protected $casts = ['consent' => 'boolean', 'consent_at' => 'datetime', 'party_id' => 'integer'];
}
