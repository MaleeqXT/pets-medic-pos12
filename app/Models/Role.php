<?php

namespace App\Models;

/**
 * A user type. `branches` = the branches everyone with it may see: codes, or ['*'] for all.
 * `business` = the one business it works for; only the Admin role has none (it sees both).
 */
class Role extends \Spatie\Permission\Models\Role
{
    protected $fillable = ['name', 'guard_name', 'branches', 'business'];

    protected function casts(): array
    {
        return ['branches' => 'array'];
    }
}
