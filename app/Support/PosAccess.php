<?php

namespace App\Support;

use Illuminate\Support\Facades\File;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;

/**
 * What a POS account may be allowed to do. The list is shared with the POS server,
 * which checks it on every request: src/access/permissions.json.
 */
class PosAccess
{
    /** The Admin role always has every permission and cannot be changed or deleted. */
    public const ADMIN = 'Admin';

    /** @return array{groups: list<array<string, mixed>>, defaultRoles: array<string, list<string>>} */
    public static function catalog(): array
    {
        static $catalog;

        return $catalog ??= File::json(base_path('src/access/permissions.json'), JSON_THROW_ON_ERROR);
    }

    /** @return list<string> */
    public static function names(): array
    {
        return collect(self::catalog()['groups'])->flatMap(fn (array $group) => array_column($group['permissions'], 'name'))->values()->all();
    }

    /**
     * Creates the permissions and starting roles that are missing. Roles that exist keep
     * whatever the admin has set.
     */
    public static function install(): void
    {
        foreach (self::names() as $name) {
            Permission::findOrCreate($name, 'web');
        }
        Role::findOrCreate(self::ADMIN, 'web');
        foreach (self::catalog()['defaultRoles'] as $name => $permissions) {
            $role = Role::findOrCreate($name, 'web');
            if ($role->wasRecentlyCreated) {
                $role->syncPermissions($permissions);
            }
        }
    }
}
