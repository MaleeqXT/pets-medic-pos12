<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One reminder to one customer, with the figures it carried and what became of it. */
class WhatsappReminderLog extends Model
{
    public const WENT = ['sent', 'delivered', 'read'];

    protected $guarded = [];

    protected $casts = [
        'customer_id' => 'integer',
        'previous_balance' => 'float',
        'new_credit' => 'float',
        'payments_received' => 'float',
        'outstanding_balance' => 'float',
        'sent_at' => 'datetime',
        'delivered_at' => 'datetime',
    ];

    public function sender(): BelongsTo
    {
        return $this->belongsTo(User::class, 'sent_by');
    }

    public function setting(): BelongsTo
    {
        return $this->belongsTo(WhatsappSetting::class, 'business', 'business');
    }
}
