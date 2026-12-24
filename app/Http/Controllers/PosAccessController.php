<?php

namespace App\Http\Controllers;

use App\Models\Role;
use App\Models\User;
use App\Support\PosAccess;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;
use Spatie\Permission\Models\Permission;

/**
 * User management for the POS (roles and permissions by spatie/laravel-permission).
 *
 * Besides the permission for each action, nobody can hand out or take over more access than
 * they have: an account may only manage users and roles whose permissions it holds itself.
 */
class PosAccessController extends Controller
{
    private const BRANCH_RULES = [
        'branches' => ['sometimes', 'array', 'max:50'],
        'branches.*' => ['string', 'regex:/\A(\*|[A-Z][A-Z0-9-]{1,7})\z/'],
    ];

    public function index(Request $request): JsonResponse
    {
        $actor = $this->allow($request, 'users.view', 'users.create', 'users.update', 'users.delete', 'roles.manage');

        return response()->json([
            'me' => $actor->id,
            // a person who works for one business does not see the other one's people and roles
            'users' => User::query()->with('roles.permissions', 'permissions')->orderBy('name')->get()
                ->filter(fn (User $user): bool => $actor->isPosAdmin() || $user->posBusiness() === $actor->posBusiness())->values()
                ->map(fn (User $user): array => $this->userData($actor, $user)),
            'roles' => Role::query()->where('guard_name', 'web')->with('permissions')->withCount('users')->orderBy('id')->get()
                ->filter(fn (Role $role): bool => $actor->isPosAdmin() || $role->business === $actor->posBusiness())->values()
                ->map(fn (Role $role): array => $this->roleData($actor, $role)),
            'groups' => PosAccess::catalog()['groups'],
            'viewOnly' => PosAccess::viewOnlyNames(),
        ])->header('Cache-Control', 'no-store');
    }

    /** The delivery boys a Khosa Traders invoice can be sent to (db:deliveryRiders): active accounts with the delivery page and nothing else. */
    public function riders(Request $request): JsonResponse
    {
        $actor = $this->allow($request, 'counter.sale', 'admin.settings');
        abort_if($actor->posBusiness() === 'pets_medic', 403, 'Deliveries are for Khosa Traders.');

        return response()->json([
            'riders' => User::query()->with('roles.permissions', 'permissions')->where('active', true)->orderBy('name')->get()
                ->filter(fn (User $user): bool => $user->posBusiness() === 'khosa_traders' && $user->posPermissions() === [PosAccess::DELIVERY])->values()
                ->map(fn (User $user): array => ['key' => $user->pos_key, 'name' => $user->name, 'username' => $user->username]),
        ])->header('Cache-Control', 'no-store');
    }

    public function storeUser(Request $request): JsonResponse
    {
        $actor = $this->allow($request, 'users.create');
        $data = $this->userInput($request);
        $role = $this->grantableRole($actor, $data['role']);
        $branches = $this->grantableBranches($actor, $role, $data['branches'] ?? []);

        $user = DB::transaction(function () use ($data, $role, $branches): User {
            $user = User::query()->create([
                'name' => $data['name'],
                'username' => $data['username'],
                'email' => Str::uuid().'@petsmedic.local',
                'password' => $data['password'],
                'active' => $data['active'] ?? true,
                'branches' => $branches,
            ]);

            return $user->assignRole($role);
        });

        return response()->json($this->userData($actor, $user), 201);
    }

    public function updateUser(Request $request, User $user): JsonResponse
    {
        $actor = $this->allow($request, 'users.update');
        $this->assertManages($actor, $user);
        $data = $this->userInput($request, $user);
        $role = $this->grantableRole($actor, $data['role']);
        $branches = $this->grantableBranches($actor, $role, $data['branches'] ?? $user->branches ?? []);
        $active = $data['active'] ?? $user->active;
        if ($actor->is($user) && (! $active || ! $user->hasRole($role))) {
            $this->refuse('You cannot switch off your own account or change your own role.');
        }

        // The signed-in account is the same object, so its session keeps working after a new password.
        $target = $actor->is($user) ? $actor : $user;
        DB::transaction(function () use ($target, $data, $role, $active, $branches): void {
            if (! $active || $role->name !== PosAccess::ADMIN) {
                $this->assertAnotherAdmin($target);
            }
            $target->fill(['name' => $data['name'], 'username' => $data['username'], 'active' => $active, 'branches' => $branches]);
            if (filled($data['password'] ?? null)) {
                $target->password = $data['password'];
            }
            $target->save();
            $target->syncRoles([$role]);
        });

        return response()->json($this->userData($actor, $target));
    }

    public function destroyUser(Request $request, User $user): JsonResponse
    {
        $actor = $this->allow($request, 'users.delete');
        if ($actor->is($user)) {
            $this->refuse('You cannot delete your own account.');
        }
        $this->assertManages($actor, $user);
        DB::transaction(function () use ($user): void {
            $this->assertAnotherAdmin($user);
            $user->delete();
        });

        return response()->json(['name' => $user->name, 'username' => $user->username]);
    }

    public function storeRole(Request $request): JsonResponse
    {
        $actor = $this->allow($request, 'roles.manage');
        $data = $this->roleInput($request, $actor);
        $business = $this->allowedBusiness($actor, $data['business'] ?? null);
        $this->assertLookOnly($business, $data['permissions']);
        $branches = $this->roleBranches($actor, $business, $data['branches'] ?? []);
        $role = DB::transaction(function () use ($data, $business, $branches): Role {
            $role = Role::create(['name' => $data['name'], 'guard_name' => 'web', 'business' => $business, 'branches' => $branches]);

            return $role->syncPermissions($this->permissions($data['permissions']));
        });

        return response()->json($this->roleData($actor, $role), 201);
    }

    public function updateRole(Request $request, Role $role): JsonResponse
    {
        $actor = $this->allow($request, 'roles.manage');
        $this->assertManagesRole($actor, $role);
        $data = $this->roleInput($request, $actor, $role);
        $business = $this->allowedBusiness($actor, $data['business'] ?? $role->business);
        $this->assertLookOnly($business, $data['permissions']);
        if ($business !== $role->business && $role->users()->exists()) {
            $this->refuse('People have this role, so its business cannot change. Make a new role for the other business.');
        }
        $branches = $this->roleBranches($actor, $business, $data['branches'] ?? $role->branches ?? []);
        DB::transaction(function () use ($role, $data, $business, $branches): void {
            $role->update(['name' => $data['name'], 'business' => $business, 'branches' => $branches]);
            $role->syncPermissions($this->permissions($data['permissions']));
        });

        return response()->json($this->roleData($actor, $role));
    }

    public function destroyRole(Request $request, Role $role): JsonResponse
    {
        $actor = $this->allow($request, 'roles.manage');
        $this->assertManagesRole($actor, $role);
        DB::transaction(function () use ($role): void {
            Role::query()->whereKey($role->id)->lockForUpdate()->first();
            if ($role->users()->exists()) {
                $this->refuse('People still have this role. Give them another role first.');
            }
            $role->delete();
        });

        return response()->json(['name' => $role->name]);
    }

    /** Any signed-in account may change its own password. */
    public function changePassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'currentPassword' => ['required', 'string', 'current_password:web'],
            'password' => $this->passwordRules(true),
        ], ['currentPassword.current_password' => 'The current password is not correct.']);
        $request->user()->update(['password' => $data['password']]);

        return response()->json(['name' => $request->user()->name]);
    }

    private function allow(Request $request, string ...$permissions): User
    {
        $actor = $request->user();
        abort_unless(array_intersect($permissions, $actor->posPermissions()) !== [], 403, 'Your role does not allow this.');

        return $actor;
    }

    private function refuse(string $message): never
    {
        throw ValidationException::withMessages(['access' => $message]);
    }

    private function userInput(Request $request, ?User $user = null): array
    {
        if (is_string($request->input('username'))) {
            $request->merge(['username' => Str::lower(trim($request->input('username')))]);
        }

        return $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'username' => ['required', 'string', 'regex:/\A[a-z0-9][a-z0-9._-]{2,47}\z/', Rule::unique('users', 'username')->ignore($user)],
            'password' => $this->passwordRules($user === null),
            'role' => ['required', 'integer'],
            'active' => ['sometimes', 'boolean'],
            ...self::BRANCH_RULES,
        ], [
            'username.regex' => 'Username: 3 to 48 letters, numbers, dots, dashes or underscores, no spaces.',
            'username.unique' => 'That username is already taken.',
            'role.required' => 'Choose the role.',
        ]);
    }

    private function passwordRules(bool $required): array
    {
        // bcrypt reads only the first 72 bytes
        $bytes = function (string $attribute, mixed $value, \Closure $fail): void {
            if (is_string($value) && strlen($value) > 72) {
                $fail('The password is too long.');
            }
        };

        return [$required ? 'required' : 'nullable', 'string', Password::min(8), $bytes];
    }

    private function roleInput(Request $request, User $actor, ?Role $role = null): array
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:48', Rule::unique('roles', 'name')->where('guard_name', 'web')->ignore($role)],
            'permissions' => ['required', 'array', 'min:1'],
            'permissions.*' => ['string', 'distinct', Rule::in(PosAccess::names())],
            'business' => ['sometimes', 'string', Rule::in([...PosAccess::BUSINESSES, PosAccess::BOTH])],
            ...self::BRANCH_RULES,
        ], [
            'name.unique' => 'There is already a role with that name.',
            'permissions.required' => 'Tick at least one thing this role may do.',
        ]);
        if (array_diff($data['permissions'], $actor->posPermissions()) !== []) {
            $this->refuse('You can only give permissions you have yourself.');
        }

        return $data;
    }

    private function permissions(array $names): array
    {
        return array_map(fn (string $name) => Permission::findOrCreate($name, 'web'), $names);
    }

    private function grantableRole(User $actor, int $id): Role
    {
        $role = Role::query()->where('guard_name', 'web')->find($id) ?? $this->refuse('That role no longer exists.');
        if (! $this->covers($actor, $role)) {
            $this->refuse('You cannot give a role with more access than your own.');
        }

        return $role;
    }

    /**
     * An Admin sees every branch anyway, so nothing is kept for one.
     *
     * @param  list<string>  $branches
     * @return list<string>|null
     */
    private function grantableBranches(User $actor, Role $role, array $branches): ?array
    {
        return $role->name === PosAccess::ADMIN ? null : $this->roleBranches($actor, $role->business, $branches);
    }

    /** Khosa Traders has no branches and a look-only role sees them all, so there is nothing to tick. */
    private function roleBranches(User $actor, ?string $business, array $branches): ?array
    {
        return in_array($business, ['khosa_traders', PosAccess::BOTH], true) ? null : $this->allowedBranches($actor, $branches);
    }

    /** A role for both businesses only looks, so only the pages with figures can be ticked for it. */
    private function assertLookOnly(string $business, array $permissions): void
    {
        if ($business === PosAccess::BOTH && array_diff($permissions, PosAccess::viewOnlyNames()) !== []) {
            $this->refuse('A role for all businesses can only look: tick admin pages with figures only.');
        }
    }

    /** The business of a role. Only an Admin chooses; everyone else makes roles for their own. */
    private function allowedBusiness(User $actor, ?string $business): string
    {
        $business ??= $actor->posBusiness() ?? $this->refuse('Choose the business this role is for.');
        if (! $actor->isPosAdmin() && $business !== $actor->posBusiness()) {
            $this->refuse('You can only make roles for your own business.');
        }

        return $business;
    }

    /**
     * @param  list<string>  $branches
     * @return list<string>|null
     */
    private function allowedBranches(User $actor, array $branches): ?array
    {
        $branches = in_array('*', $branches, true) ? ['*'] : array_values(array_unique($branches));
        if (! $actor->seesBranches($branches)) {
            $this->refuse('You can only give branches you can see yourself.');
        }

        return $branches ?: null;
    }

    private function covers(User $actor, Role $role): bool
    {
        return $actor->isPosAdmin()
            || ($role->name !== PosAccess::ADMIN && $role->business === $actor->posBusiness() && $role->permissions->pluck('name')->diff($actor->posPermissions())->isEmpty()
                && $actor->seesBranches($role->branches ?? []));
    }

    private function manages(User $actor, User $user): bool
    {
        return $actor->isPosAdmin()
            || (! $user->isPosAdmin() && $user->posBusiness() === $actor->posBusiness() && array_diff($user->posPermissions(), $actor->posPermissions()) === []
                && $actor->seesBranches($user->posBranches()));
    }

    private function assertManages(User $actor, User $user): void
    {
        abort_unless($this->manages($actor, $user), 403, 'This person has more access than you: ask an Admin.');
    }

    private function assertManagesRole(User $actor, Role $role): void
    {
        abort_if($role->guard_name !== 'web', 404);
        if ($role->name === PosAccess::ADMIN) {
            $this->refuse('The Admin role always has full access and cannot be changed.');
        }
        abort_unless($this->covers($actor, $role), 403, 'This role has more access than you: ask an Admin.');
    }

    /** There must always be an active Admin. Call inside a transaction: the role row is the lock. */
    private function assertAnotherAdmin(User $user): void
    {
        if (! $user->isPosAdmin()) {
            return;
        }
        Role::query()->where('name', PosAccess::ADMIN)->lockForUpdate()->first();
        if (! User::role(PosAccess::ADMIN)->where('active', true)->whereKeyNot($user->id)->exists()) {
            $this->refuse('There must always be at least one active Admin.');
        }
    }

    private function userData(User $actor, User $user): array
    {
        $role = $user->roles->first();

        return [
            'id' => $user->id,
            'name' => $user->name,
            'username' => $user->username,
            'posKey' => $user->pos_key, // finds this account's row in the POS books (cashier shifts)
            'posUserId' => $user->pos_user_id,
            'roleId' => $role?->id,
            'role' => $role?->name,
            'business' => $user->isPosViewOnly() ? PosAccess::BOTH : $user->posBusiness(),
            'active' => $user->active,
            'permissions' => $user->posPermissions(),
            'branches' => $user->posBranches(),
            'ownBranches' => $user->branches ?? [], // ticked for the person, without those of the role
            'created' => $user->created_at?->toDateString(),
            'manageable' => $this->manages($actor, $user),
        ];
    }

    private function roleData(User $actor, Role $role): array
    {
        $admin = $role->name === PosAccess::ADMIN;

        return [
            'id' => $role->id,
            'name' => $role->name,
            'locked' => $admin,
            'business' => $admin ? null : $role->business,
            'users' => $role->users_count ?? $role->users()->count(),
            'permissions' => $admin ? PosAccess::names() : $role->permissions->pluck('name')->all(),
            'branches' => $admin || $role->isViewOnly() ? ['*'] : ($role->branches ?? []),
            'grantable' => $this->covers($actor, $role),
        ];
    }
}
