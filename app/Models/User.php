<?php

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;
use App\Support\PosAccess;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Str;
use Laravel\Passport\Contracts\OAuthenticatable;
use Laravel\Passport\HasApiTokens;
use Spatie\Permission\Traits\HasRoles;

#[Fillable(['name', 'email', 'username', 'password', 'pos_user_id', 'active', 'branches'])]
#[Hidden(['password', 'remember_token'])]
class User extends Authenticatable implements OAuthenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, HasRoles, Notifiable;

    /** @var array<string, mixed> */
    protected $attributes = ['active' => true];

    protected static function booted(): void
    {
        // pos_key names this account in the POS books, whichever database they are in.
        static::creating(function (User $user): void {
            $user->pos_key ??= (string) Str::uuid();
        });
        // A new password or a switched-off account ends "Remember me" on every device.
        static::updating(function (User $user): void {
            if ($user->isDirty(['password', 'active'])) {
                $user->setRememberToken(Str::random(60));
            }
        });
    }

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'pos_user_id' => 'integer',
            'active' => 'boolean',
            'branches' => 'array',
        ];
    }

    public function isPosAdmin(): bool
    {
        return $this->hasRole(PosAccess::ADMIN);
    }

    /** Sees both businesses and every branch, and cannot change anything (the POS server refuses it). */
    public function isPosViewOnly(): bool
    {
        return ! $this->isPosAdmin() && ($this->roles->first()?->isViewOnly() ?? false);
    }

    /** @return list<string> */
    public function posPermissions(): array
    {
        if ($this->isPosAdmin()) {
            return PosAccess::names();
        }
        $offered = $this->isPosViewOnly() ? PosAccess::viewOnlyNames() : PosAccess::names();

        return array_values(array_intersect($offered, $this->getAllPermissions()->pluck('name')->all()));
    }

    /**
     * The branches this account may see besides the one its PC belongs to: those of its role and
     * those ticked for the person. Codes, or ['*'] for all.
     *
     * @return list<string>
     */
    public function posBranches(): array
    {
        if ($this->isPosAdmin() || $this->isPosViewOnly()) {
            return ['*'];
        }
        $all = [...$this->roles->flatMap(fn (Role $role): array => $role->branches ?? []), ...($this->branches ?? [])];

        return in_array('*', $all, true) ? ['*'] : array_values(array_unique($all));
    }

    /** The one business this account works for; null = both (Admin, or a look-only role). */
    public function posBusiness(): ?string
    {
        return $this->isPosAdmin() || $this->isPosViewOnly() ? null : ($this->roles->first()?->business ?? PosAccess::BUSINESSES[0]);
    }

    /** @param list<string> $branches */
    public function seesBranches(array $branches): bool
    {
        return in_array('*', $this->posBranches(), true) || array_diff($branches, $this->posBranches()) === [];
    }

    public function canPos(string $permission): bool
    {
        return in_array($permission, $this->posPermissions(), true);
    }
}
