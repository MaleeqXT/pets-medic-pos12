<?php

namespace App\Support;

use App\Models\Role;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;
use Spatie\Permission\Models\Permission;

/**
 * What a POS account may be allowed to do. The list is shared with the POS server,
 * which checks it on every request: src/access/permissions.json.
 */
class PosAccess
{
    /** The Admin role always has every permission and cannot be changed or deleted. */
    public const ADMIN = 'Admin';

    /** Khosa Traders and The Pets Medic each have their own roles (owner, 2026-12-19). */
    public const BUSINESSES = ['pets_medic', 'khosa_traders'];

    /** A role that sees both businesses and changes nothing; only an Admin makes or gives one. */
    public const BOTH = 'both';

    /** Opens a delivery boy's own page (Khosa Traders). */
    public const DELIVERY = 'delivery.work';

    /** @return array{groups: list<array<string, mixed>>, viewOnly: list<string>, defaultRoles: array<string, array{business: string, permissions: list<string>}>} */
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

    /** What a look-only role may hold: the pages with figures. @return list<string> */
    public static function viewOnlyNames(): array
    {
        return self::catalog()['viewOnly'];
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
        foreach (self::catalog()['defaultRoles'] as $name => $start) {
            $role = Role::findOrCreate($name, 'web');
            if ($role->wasRecentlyCreated) {
                if (Schema::hasColumn('roles', 'business')) { // not yet, while the first migrations run
                    $role->update(['business' => $start['business']]);
                }
                $role->syncPermissions($start['permissions']);
            }
        }
    }
}
