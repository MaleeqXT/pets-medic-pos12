<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Support\PosAccess;
use Illuminate\Console\Command;
use Illuminate\Support\Str;
use Spatie\Permission\Models\Role;

class CreatePosLogin extends Command
{
    protected $signature = 'pos:user {username=admin} {--pos-user=2 : ID of the existing POS user} {--role= : Role for a new login (POS user 2 becomes Admin, others Cashier)} {--generate : Generate and display an initial password} {--reset : Replace the password for an existing username}';

    protected $description = 'Create a web login linked to an existing POS user';

    public function handle(): int
    {
        $username = Str::lower(trim($this->argument('username')));
        $posUserId = filter_var($this->option('pos-user'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        if (! preg_match('/^[a-z0-9][a-z0-9._-]{2,47}$/', $username) || $posUserId === false) {
            $this->error('Use a 3-48 character username and a valid POS user ID.');

            return self::FAILURE;
        }

        $user = User::query()->firstOrNew(['username' => $username]);
        if ($user->exists && ! $this->option('reset')) {
            $this->error('That login already exists. Use --reset to replace its password.');

            return self::FAILURE;
        }

        if ($user->exists) {
            $posUserId = $user->pos_user_id;
        } elseif (User::query()->where('pos_user_id', $posUserId)->exists()) {
            $this->error('That POS user already has a web login.');

            return self::FAILURE;
        }

        $role = $this->option('role') ?: ($posUserId === 2 ? PosAccess::ADMIN : 'Cashier');
        if (! $user->exists && ! Role::query()->where('name', $role)->exists()) {
            $this->error("There is no role \"{$role}\".");

            return self::FAILURE;
        }

        $generated = $this->option('generate');
        $password = $generated ? Str::random(24) : $this->secret('Password (at least 12 characters)');
        if (! is_string($password) || Str::length($password) < 12 || strlen($password) > 72) {
            $this->error('Use a password with at least 12 characters and at most 72 bytes.');

            return self::FAILURE;
        }

        $user->fill([
            'name' => $user->name ?? $username,
            'email' => $user->email ?? $username.'@petsmedic.local',
            'pos_user_id' => $posUserId,
            'password' => $password,
        ])->save();
        if ($user->wasRecentlyCreated) {
            $user->assignRole($role);
        }

        $this->info("POS login ready for {$username}.");
        if ($generated) {
            $this->line("Initial password: {$password}");
        }

        return self::SUCCESS;
    }
}
