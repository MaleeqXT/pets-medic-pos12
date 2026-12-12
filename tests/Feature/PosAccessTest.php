<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\PosAccess;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Spatie\Permission\Models\Role;
use Tests\TestCase;

class PosAccessTest extends TestCase
{
    use RefreshDatabase;

    private function account(string $username, string $role): User
    {
        return User::factory()->create(['username' => $username, 'name' => ucfirst($username)])->assignRole($role);
    }

    private function roleId(string $name): int
    {
        return Role::findByName($name, 'web')->id;
    }

    /** A role made for one test, with exactly these permissions. */
    private function role(string $name, array $permissions): Role
    {
        return Role::create(['name' => $name, 'guard_name' => 'web'])->syncPermissions($permissions);
    }

    public function test_the_admin_creates_edits_and_deletes_users(): void
    {
        $this->actingAs($this->account('boss', PosAccess::ADMIN));
        $id = $this->postJson('/pos/users', ['name' => 'Imran', 'username' => ' Imran.K ', 'password' => 'till-two-9', 'role' => $this->roleId('Cashier')])
            ->assertCreated()->assertJsonPath('username', 'imran.k')->assertJsonPath('role', 'Cashier')->assertJsonMissingPath('password')->json('id');
        $this->postJson('/pos/users', ['name' => 'Other', 'username' => 'IMRAN.K', 'password' => 'till-two-9', 'role' => $this->roleId('Cashier')])
            ->assertUnprocessable()->assertJsonPath('message', 'That username is already taken.');
        $this->postJson('/pos/users', ['name' => 'Short', 'username' => 'short', 'password' => '1234567', 'role' => $this->roleId('Cashier')])->assertUnprocessable();

        // A blank password keeps the old one; the username and role can change.
        $this->putJson("/pos/users/{$id}", ['name' => 'Imran Khan', 'username' => 'imran', 'password' => '', 'role' => $this->roleId('Manager')])
            ->assertOk()->assertJsonPath('role', 'Manager');
        $this->getJson('/pos/access')->assertOk()->assertJsonCount(2, 'users')->assertJsonCount(3, 'roles');
        $this->postJson('/logout')->assertNoContent();
        $this->postJson('/login', ['username' => 'imran', 'password' => 'till-two-9'])->assertOk();
        $this->postJson('/logout')->assertNoContent();

        $this->actingAs(User::query()->where('username', 'boss')->first());
        $this->deleteJson("/pos/users/{$id}")->assertOk()->assertJsonPath('name', 'Imran Khan');
        $this->assertDatabaseMissing('users', ['id' => $id]);
        $this->assertDatabaseMissing('model_has_roles', ['model_id' => $id]);
    }

    public function test_the_session_tells_the_pos_what_the_account_may_do(): void
    {
        $this->actingAs($this->account('till', 'Cashier'))->getJson('/pos/session')->assertOk()
            ->assertJsonPath('role', 'Cashier')
            ->assertJsonPath('permissions', PosAccess::catalog()['defaultRoles']['Cashier']);
        $this->actingAs($this->account('boss', PosAccess::ADMIN))->getJson('/pos/session')->assertJsonPath('permissions', PosAccess::names());
    }

    public function test_a_cashier_cannot_reach_user_management(): void
    {
        $other = $this->account('other', 'Cashier');
        $this->actingAs($this->account('till', 'Cashier'));
        $this->getJson('/pos/access')->assertForbidden();
        $this->postJson('/pos/users', [])->assertForbidden();
        $this->putJson("/pos/users/{$other->id}", [])->assertForbidden();
        $this->deleteJson("/pos/users/{$other->id}")->assertForbidden();
        $this->postJson('/pos/roles', [])->assertForbidden();
        $this->putJson('/pos/roles/'.$this->roleId('Cashier'), [])->assertForbidden();
        $this->deleteJson('/pos/roles/'.$this->roleId('Cashier'))->assertForbidden();
    }

    public function test_nobody_can_gain_or_take_over_more_access_than_they_have(): void
    {
        $admin = $this->account('boss', PosAccess::ADMIN);
        $manager = $this->account('manager', 'Manager');
        $own = $this->role('Till lead', ['counter.sale', 'users.view', 'users.create', 'users.update', 'users.delete', 'roles.manage']);
        $lead = $this->account('lead', 'Till lead');
        $this->actingAs($lead);

        foreach ([PosAccess::ADMIN, 'Manager'] as $role) {
            $this->postJson('/pos/users', ['name' => 'X', 'username' => 'sneaky', 'password' => 'long-enough', 'role' => $this->roleId($role)])->assertUnprocessable();
        }
        foreach ([$admin, $manager] as $user) {
            $this->putJson("/pos/users/{$user->id}", ['name' => 'X', 'username' => 'taken-over', 'password' => 'long-enough', 'role' => $own->id])->assertForbidden();
            $this->deleteJson("/pos/users/{$user->id}")->assertForbidden();
        }
        $this->putJson("/pos/roles/{$own->id}", ['name' => 'Till lead', 'permissions' => ['counter.sale', 'admin.statements']])->assertUnprocessable();
        $this->putJson('/pos/roles/'.$this->roleId('Manager'), ['name' => 'Manager', 'permissions' => ['counter.sale']])->assertForbidden();
        $this->putJson("/pos/users/{$lead->id}", ['name' => 'Lead', 'username' => 'lead', 'role' => $this->role('Small', ['counter.sale'])->id])->assertUnprocessable();
        $this->assertTrue(Role::findByName('Manager', 'web')->hasPermissionTo('admin.statements'));

        // What it may do: people below it.
        $this->postJson('/pos/users', ['name' => 'Y', 'username' => 'junior', 'password' => 'long-enough', 'role' => $this->roleId('Small')])->assertCreated();
    }

    public function test_roles_can_be_created_changed_and_deleted_but_admin_is_fixed(): void
    {
        $this->actingAs($this->account('boss', PosAccess::ADMIN));
        $id = $this->postJson('/pos/roles', ['name' => 'Doctor', 'permissions' => ['counter.opd']])->assertCreated()->json('id');
        $this->postJson('/pos/roles', ['name' => 'Doctor', 'permissions' => ['counter.opd']])->assertUnprocessable();
        $this->postJson('/pos/roles', ['name' => 'Odd', 'permissions' => ['everything']])->assertUnprocessable();
        $this->postJson('/pos/roles', ['name' => 'Empty', 'permissions' => []])->assertUnprocessable();
        $doctor = $this->account('doctor', 'Doctor');
        $this->putJson("/pos/roles/{$id}", ['name' => 'Vet', 'permissions' => ['counter.opd', 'counter.today']])->assertOk();
        $this->assertSame(['counter.opd', 'counter.today'], $doctor->fresh()->posPermissions());
        $this->deleteJson("/pos/roles/{$id}")->assertUnprocessable();
        $doctor->delete();
        $this->deleteJson("/pos/roles/{$id}")->assertOk();

        $admin = $this->roleId(PosAccess::ADMIN);
        $this->putJson("/pos/roles/{$admin}", ['name' => 'Admin', 'permissions' => ['counter.sale']])->assertUnprocessable();
        $this->deleteJson("/pos/roles/{$admin}")->assertUnprocessable();
    }

    public function test_an_active_admin_always_remains(): void
    {
        $boss = $this->account('boss', PosAccess::ADMIN);
        $second = $this->account('second', PosAccess::ADMIN);
        $second->update(['active' => false]);
        $this->actingAs($boss);
        $same = ['name' => 'Boss', 'username' => 'boss'];
        $this->deleteJson("/pos/users/{$boss->id}")->assertUnprocessable();
        $this->putJson("/pos/users/{$boss->id}", $same + ['role' => $this->roleId('Cashier')])->assertUnprocessable();
        $this->putJson("/pos/users/{$boss->id}", $same + ['role' => $this->roleId(PosAccess::ADMIN), 'active' => false])->assertUnprocessable();
        $this->assertTrue($boss->fresh()->isPosAdmin() && $boss->fresh()->active);
        $this->deleteJson("/pos/users/{$second->id}")->assertOk();
    }

    public function test_switching_an_account_off_stops_it_at_once(): void
    {
        $till = $this->account('till', 'Cashier');
        $this->postJson('/login', ['username' => 'till', 'password' => 'password'])->assertOk();
        $this->getJson('/pos/session')->assertOk();
        User::query()->whereKey($till->id)->update(['active' => false]);
        $this->app['auth']->forgetGuards();
        $this->getJson('/pos/session')->assertForbidden();
        $this->postJson('/logout');
        $this->postJson('/login', ['username' => 'till', 'password' => 'password'])->assertUnprocessable();
    }

    public function test_everyone_can_change_their_own_password(): void
    {
        $this->account('till', 'Cashier');
        $this->postJson('/login', ['username' => 'till', 'password' => 'password'])->assertOk();
        $this->getJson('/pos/session')->assertOk();
        $this->putJson('/pos/password', ['currentPassword' => 'wrong', 'password' => 'new-password'])->assertUnprocessable();
        $this->putJson('/pos/password', ['currentPassword' => 'password', 'password' => 'new-password'])->assertOk();
        $this->app['auth']->forgetGuards();
        $this->getJson('/pos/session')->assertOk();
        $this->postJson('/logout')->assertNoContent();
        $this->postJson('/login', ['username' => 'till', 'password' => 'password'])->assertUnprocessable();
        $this->postJson('/login', ['username' => 'till', 'password' => 'new-password'])->assertOk();
    }

    public function test_a_password_reset_signs_the_person_out(): void
    {
        $till = $this->account('till', 'Cashier');
        $this->postJson('/login', ['username' => 'till', 'password' => 'password'])->assertOk();
        $this->getJson('/pos/session')->assertOk();
        $till->fresh()->update(['password' => 'reset-by-admin']);
        $this->app['auth']->forgetGuards();
        $this->getJson('/pos/session')->assertUnauthorized();
    }
}
