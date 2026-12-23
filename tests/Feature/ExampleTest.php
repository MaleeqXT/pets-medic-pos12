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
        config(['pos.live_port' => 1]); // the real books may be running on this PC
        $this->get('/pos/open')->assertRedirect('http://'.$host.':'.config('pos.practice_port').'/');
        $this->get('/pos/open?desk=live')->assertRedirect('http://'.$host.':'.config('pos.live_port').'/');
        $this->postJson('/logout')->assertNoContent();
        $this->getJson('/pos/session')->assertUnauthorized();
    }

    /** Signing in on this address when only the real books run must not end on the practice books' empty port. */
    public function test_sign_in_opens_the_books_that_are_running(): void
    {
        $listen = fn () => stream_socket_server('tcp://127.0.0.1:0');
        $portOf = fn ($socket) => (int) substr(strrchr(stream_socket_get_name($socket, false), ':'), 1);
        [$live, $practice] = [$listen(), $listen()];
        config(['pos.live_port' => $portOf($live), 'pos.practice_port' => $portOf($practice)]);
        $this->actingAs(User::factory()->create(['username' => 'admin', 'pos_user_id' => 2]));
        $opens = fn ($port) => 'http://'.parse_url(config('app.url'), PHP_URL_HOST).":{$port}/";

        $this->get('/pos/open?desk=practice')->assertRedirect($opens(config('pos.practice_port')));
        fclose($practice);
        $this->get('/pos/open?desk=practice')->assertRedirect($opens(config('pos.live_port')));
    }

    /** "Remember me": signed in again after the session has run out; a sign-out or a new password ends it. */
    public function test_remember_me_keeps_the_person_signed_in(): void
    {
        $user = User::factory()->create(['username' => 'admin', 'pos_user_id' => 2]);
        $name = $this->app['auth']->guard('web')->getRecallerName();
        $login = function (array $more = []) use ($name) {
            $this->app['auth']->forgetGuards();
            $this->flushSession();

            return $this->postJson('/login', ['username' => 'admin', 'password' => 'password'] + $more)->assertOk()->getCookie($name);
        };
        // later, in a browser that only has this cookie left
        $later = function ($cookie) use ($name) {
            $this->app['auth']->forgetGuards();
            $this->flushSession();

            return $this->withCredentials()->withCookie($name, $cookie->getValue())->getJson('/pos/session');
        };

        $this->assertNull($login());
        $cookie = $login(['remember' => true]);
        $this->assertEqualsWithDelta(now()->addDays(30)->getTimestamp(), $cookie->getExpiresTime(), 60);
        $later($cookie)->assertOk()->assertJsonPath('posUserId', 2);
        $this->postJson('/logout')->assertNoContent();
        $later($cookie)->assertUnauthorized();

        $cookie = $login(['remember' => true]);
        $later($cookie)->assertOk();
        $user->fresh()->update(['password' => 'another-one']);
        $later($cookie)->assertUnauthorized();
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
