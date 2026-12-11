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
}
