<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\User;
use App\Support\PosAccess;
use Illuminate\Foundation\Testing\RefreshDatabase;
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
    private function role(string $name, array $permissions, string $business = 'pets_medic'): Role
    {
        return Role::create(['name' => $name, 'guard_name' => 'web', 'business' => $business])->syncPermissions($permissions);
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
        $this->getJson('/pos/access')->assertOk()->assertJsonCount(2, 'users')->assertJsonCount(7, 'roles');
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
            ->assertJsonPath('permissions', PosAccess::catalog()['defaultRoles']['Cashier']['permissions']);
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

    public function test_the_admin_chooses_which_branches_a_person_sees(): void
    {
        $boss = $this->account('boss', PosAccess::ADMIN);
        $this->actingAs($boss)->getJson('/pos/session')->assertJsonPath('branches', ['*']);
        $person = ['name' => 'Accounts', 'username' => 'accounts', 'password' => 'long-enough', 'role' => $this->roleId('Manager')];

        // Nothing ticked: only the branch of the PC they work on.
        $id = $this->postJson('/pos/users', $person)->assertCreated()->assertJsonPath('branches', [])->json('id');
        $this->putJson("/pos/users/{$id}", ['branches' => ['QR', 'BH', 'QR']] + $person)->assertOk()->assertJsonPath('branches', ['QR', 'BH']);
        $this->putJson("/pos/users/{$id}", $person)->assertOk()->assertJsonPath('branches', ['QR', 'BH']); // not sent = kept
        $this->putJson("/pos/users/{$id}", ['branches' => ['QR', '*']] + $person)->assertOk()->assertJsonPath('branches', ['*']);
        $this->putJson("/pos/users/{$id}", ['branches' => ['../x']] + $person)->assertUnprocessable();
        $this->putJson("/pos/users/{$id}", ['branches' => []] + $person)->assertOk()->assertJsonPath('branches', []);

        // Nobody gives a branch they cannot see, or changes someone who sees more than they do.
        $lead = $this->account('lead', 'Manager');
        $lead->givePermissionTo('users.create', 'users.update');
        $lead->update(['branches' => ['QR']]);
        $this->actingAs($lead->fresh())->getJson('/pos/session')->assertJsonPath('branches', ['QR']);
        $this->postJson('/pos/users', ['username' => 'two', 'branches' => ['BH']] + $person)->assertUnprocessable();
        $this->postJson('/pos/users', ['username' => 'two', 'branches' => ['*']] + $person)->assertUnprocessable();
        $this->postJson('/pos/users', ['username' => 'two', 'branches' => ['QR']] + $person)->assertCreated();
        $this->putJson("/pos/users/{$lead->id}", ['name' => 'Lead', 'username' => 'lead', 'role' => $this->roleId('Manager'), 'branches' => ['*']])->assertUnprocessable();
        User::query()->whereKey($id)->update(['branches' => '["BH"]']);
        $this->putJson("/pos/users/{$id}", $person)->assertForbidden();
    }

    public function test_a_role_decides_which_branches_its_people_see(): void
    {
        $boss = $this->account('boss', PosAccess::ADMIN);
        $this->actingAs($boss);
        $role = ['name' => 'Area lead', 'business' => 'pets_medic', 'permissions' => ['admin.statements']];
        $id = $this->postJson('/pos/roles', $role + ['branches' => ['QR', 'QR']])->assertCreated()->assertJsonPath('branches', ['QR'])->json('id');
        $this->putJson("/pos/roles/{$id}", $role)->assertOk()->assertJsonPath('branches', ['QR']); // not sent = kept
        $this->putJson("/pos/roles/{$id}", $role + ['branches' => ['../x']])->assertUnprocessable();

        // The role's branches and the person's own add up.
        $person = ['name' => 'Lead', 'username' => 'area', 'password' => 'long-enough', 'role' => $id, 'branches' => ['BH']];
        $this->postJson('/pos/users', $person)->assertCreated()->assertJsonPath('branches', ['QR', 'BH'])->assertJsonPath('ownBranches', ['BH']);
        $lead = $this->account('lead', 'Area lead');
        $lead->update(['branches' => ['BH']]);
        $this->actingAs($lead->fresh())->getJson('/pos/session')->assertJsonPath('branches', ['QR', 'BH']);

        // A change to the role applies at once to everyone with it.
        $this->actingAs($boss)->putJson("/pos/roles/{$id}", $role + ['branches' => ['*']])->assertOk();
        $this->actingAs($lead->fresh())->getJson('/pos/session')->assertJsonPath('branches', ['*']);
        $this->actingAs($boss)->putJson("/pos/roles/{$id}", $role + ['branches' => []])->assertOk()->assertJsonPath('branches', []);
        $this->actingAs($lead->fresh())->getJson('/pos/session')->assertJsonPath('branches', ['BH']);

        // Nobody makes, changes or gives a role that sees more branches than they do.
        $lead->givePermissionTo('roles.manage', 'users.create');
        $this->actingAs($lead->fresh());
        $this->postJson('/pos/roles', ['name' => 'Wide', 'permissions' => ['admin.statements'], 'branches' => ['QR']])->assertUnprocessable();
        $this->postJson('/pos/roles', ['name' => 'Same', 'permissions' => ['admin.statements'], 'branches' => ['BH']])->assertCreated();
        $wide = Role::create(['name' => 'Wide', 'guard_name' => 'web', 'business' => 'pets_medic', 'branches' => ['QR']])->syncPermissions(['admin.statements']);
        $this->putJson("/pos/roles/{$wide->id}", ['name' => 'Wide', 'permissions' => ['admin.statements']])->assertForbidden();
        $this->postJson('/pos/users', ['username' => 'three', 'role' => $wide->id, 'branches' => []] + $person)->assertUnprocessable();
    }

    public function test_each_business_has_its_own_roles_and_people(): void
    {
        $boss = $this->account('boss', PosAccess::ADMIN);
        $this->actingAs($boss)->getJson('/pos/session')->assertJsonPath('business', null);
        $role = ['name' => 'Vaccine sales', 'permissions' => ['counter.sale', 'users.view', 'users.create', 'users.update', 'roles.manage']];
        $this->postJson('/pos/roles', $role)->assertUnprocessable()->assertJsonPath('message', 'Choose the business this role is for.');
        $this->postJson('/pos/roles', $role + ['business' => 'both'])->assertUnprocessable();
        // Khosa Traders has no branches: ticked ones are not kept
        $id = $this->postJson('/pos/roles', $role + ['business' => 'khosa_traders', 'branches' => ['QR']])
            ->assertCreated()->assertJsonPath('business', 'khosa_traders')->assertJsonPath('branches', [])->json('id');
        $this->account('clinic', 'Cashier');
        $seller = $this->account('seller', 'Vaccine sales');
        $this->putJson("/pos/roles/{$id}", $role + ['business' => 'pets_medic'])->assertUnprocessable(); // someone has it

        // Someone of Khosa Traders sees and makes only its own roles and people.
        $this->actingAs($seller->fresh())->getJson('/pos/session')->assertJsonPath('business', 'khosa_traders');
        $seen = $this->getJson('/pos/access')->assertOk()->json();
        $this->assertSame(['seller'], array_column($seen['users'], 'username'));
        $this->assertSame(['khosa_traders'], array_values(array_unique(array_column($seen['roles'], 'business'))));
        $this->postJson('/pos/roles', ['name' => 'X', 'permissions' => ['counter.sale'], 'business' => 'pets_medic'])->assertUnprocessable();
        $this->postJson('/pos/roles', ['name' => 'Y', 'permissions' => ['counter.sale']])->assertCreated()->assertJsonPath('business', 'khosa_traders');
        $this->putJson('/pos/roles/'.$this->role('Small', ['counter.sale'])->id, ['name' => 'Small', 'permissions' => ['counter.sale']])->assertForbidden();
        $person = ['name' => 'New', 'username' => 'fresh', 'password' => 'long-enough'];
        $this->postJson('/pos/users', $person + ['role' => $this->roleId('Small')])->assertUnprocessable();
        $this->postJson('/pos/users', $person + ['role' => $this->roleId('Y')])->assertCreated()->assertJsonPath('business', 'khosa_traders');
    }

    public function test_roles_can_be_created_changed_and_deleted_but_admin_is_fixed(): void
    {
        $this->actingAs($this->account('boss', PosAccess::ADMIN));
        $id = $this->postJson('/pos/roles', ['name' => 'Doctor', 'business' => 'pets_medic', 'permissions' => ['counter.opd']])->assertCreated()->json('id');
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

    public function test_the_look_only_owner_sees_both_businesses_and_only_an_admin_gives_that_role(): void
    {
        $name = 'Owner (view only)';
        $owner = $this->account('khan', $name);
        $this->actingAs($owner)->getJson('/pos/session')->assertOk()
            ->assertJson(['business' => null, 'viewOnly' => true, 'branches' => ['*'], 'permissions' => PosAccess::viewOnlyNames()]);
        foreach (['/pos/access', '/pos/riders'] as $page) {
            $this->getJson($page)->assertForbidden();
        }
        $this->actingAs($this->account('till', 'Cashier'))->getJson('/pos/session')->assertJson(['viewOnly' => false]);

        // a manager of one business who may add users cannot give it, and does not see it
        $chief = User::factory()->create()->assignRole($this->role('Chief', ['users.view', 'users.create', 'roles.manage', ...PosAccess::viewOnlyNames()]));
        $this->actingAs($chief)->postJson('/pos/users', ['name' => 'X', 'username' => 'xxx', 'password' => 'password', 'role' => $this->roleId($name)])->assertUnprocessable();
        $this->postJson('/pos/roles', ['name' => 'Look', 'business' => 'both', 'permissions' => ['admin.sales']])->assertUnprocessable();
        $this->getJson('/pos/access')->assertOk()->assertJsonMissing(['name' => $name]);

        // an Admin can; such a role never gets anything that changes the books or the users
        $this->actingAs($this->account('boss', PosAccess::ADMIN));
        $this->postJson('/pos/roles', ['name' => 'Look', 'business' => 'both', 'permissions' => ['admin.sales', 'counter.sale']])->assertUnprocessable();
        $this->postJson('/pos/roles', ['name' => 'Look', 'business' => 'both', 'permissions' => ['admin.sales']])->assertCreated()->assertJson(['business' => 'both', 'branches' => ['*']]);
        Role::findByName($name, 'web')->givePermissionTo('users.delete', 'counter.sale');
        $this->assertSame(PosAccess::viewOnlyNames(), $owner->fresh()->posPermissions());
    }

    public function test_the_delivery_boys_an_invoice_can_be_sent_to(): void
    {
        $bilal = $this->account('bilal', 'Delivery boy');
        $this->account('off', 'Delivery boy')->update(['active' => false]);
        $this->account('till', 'Khosa Traders Cashier');
        $this->assertSame([PosAccess::DELIVERY], $bilal->posPermissions());
        $this->assertSame('khosa_traders', $bilal->posBusiness());

        foreach (['boss' => PosAccess::ADMIN, 'asif' => 'Khosa Traders Cashier'] as $name => $role) {
            $this->actingAs($this->account($name, $role))->getJson('/pos/riders')->assertOk()
                ->assertExactJson(['riders' => [['key' => $bilal->pos_key, 'name' => 'Bilal', 'username' => 'bilal']]]);
        }
        $this->actingAs($this->account('clinic', 'Cashier'))->getJson('/pos/riders')->assertForbidden();
        $this->actingAs($bilal)->getJson('/pos/riders')->assertForbidden();
        $this->actingAs($bilal)->getJson('/pos/access')->assertForbidden();
    }
}
