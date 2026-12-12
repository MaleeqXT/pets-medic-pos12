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
use Spatie\Permission\Traits\HasRoles;

#[Fillable(['name', 'email', 'username', 'password', 'pos_user_id', 'active'])]
#[Hidden(['password', 'remember_token'])]
class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, HasRoles, Notifiable;

    /** @var array<string, mixed> */
    protected $attributes = ['active' => true];

    protected static function booted(): void
    {
        // pos_key names this account in the POS books, whichever database they are in.
        static::creating(function (User $user): void {
            $user->pos_key ??= (string) Str::uuid();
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
        ];
    }

    public function isPosAdmin(): bool
    {
        return $this->hasRole(PosAccess::ADMIN);
    }

    /** @return list<string> */
    public function posPermissions(): array
    {
        return $this->isPosAdmin()
            ? PosAccess::names()
            : array_values(array_intersect(PosAccess::names(), $this->getAllPermissions()->pluck('name')->all()));
    }

    public function canPos(string $permission): bool
    {
        return in_array($permission, $this->posPermissions(), true);
    }
}
