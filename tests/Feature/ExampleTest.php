<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExampleTest extends TestCase
{
    use RefreshDatabase;

    /**
     * A basic test example.
     */
    public function test_the_home_page_opens_the_laravel_login(): void
    {
        $response = $this->get('/');

        $response->assertRedirect('/login');
        $this->get('/login')->assertOk()->assertHeader('Content-Type', 'text/html; charset=UTF-8');
        $this->getJson('/pos/session')->assertUnauthorized();
    }

    public function test_fortify_signs_in_with_username_and_revokes_the_session_on_logout(): void
    {
        User::factory()->create(['username' => 'admin', 'pos_user_id' => 2]);

        $this->postJson('/login', ['username' => 'admin', 'password' => 'wrong'])->assertUnprocessable();
        $this->postJson('/login', ['username' => 'admin', 'password' => 'password'])->assertOk();
        $this->getJson('/pos/session')->assertOk()->assertJsonPath('posUserId', 2);
        $host = parse_url(config('app.url'), PHP_URL_HOST);
        $this->get('/pos/open')->assertRedirect('http://'.$host.':'.config('pos.practice_port').'/');
        $this->get('/pos/open?desk=live')->assertRedirect('http://'.$host.':'.config('pos.live_port').'/');
        $this->postJson('/logout')->assertNoContent();
        $this->getJson('/pos/session')->assertUnauthorized();
    }

    /** Online, the dashboard is on the same https address as the sign-in (behind Caddy). */
    public function test_online_the_dashboard_opens_on_the_same_https_address(): void
    {
        config(['pos.public_url' => 'https://pos.example.test']);
        $this->actingAs(User::factory()->create(['username' => 'boss', 'pos_user_id' => 2]));
        $this->get('https://pos.example.test/pos/open?desk=live')->assertRedirect('/src/renderer/index.html');
        // on the shop PC (another address) it is the books server on its own port, as before
        $host = parse_url(config('app.url'), PHP_URL_HOST);
        $this->get('http://'.$host.'/pos/open?desk=live')->assertRedirect('http://'.$host.':'.config('pos.live_port').'/');
    }
}
