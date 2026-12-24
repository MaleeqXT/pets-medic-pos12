<?php

namespace App\Models;

use App\Support\PosAccess;

/**
 * A user type. `branches` = the branches everyone with it may see: codes, or ['*'] for all.
 * `business` = the one business it works for; only the Admin role has none (it sees both).
 * 'both' = sees both businesses and every branch, and can only look (owner, 2026-12-24).
 */
class Role extends \Spatie\Permission\Models\Role
{
    protected $fillable = ['name', 'guard_name', 'branches', 'business'];

    public function isViewOnly(): bool
    {
        return $this->business === PosAccess::BOTH;
    }

    protected function casts(): array
    {
        return ['branches' => 'array'];
    }
}
