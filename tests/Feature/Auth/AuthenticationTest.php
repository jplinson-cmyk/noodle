<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AuthenticationTest extends TestCase
{
    use RefreshDatabase;

    public function test_login_screen_can_be_rendered(): void
    {
        $response = $this->get(route('login'));

        $response->assertOk();
    }

    public function test_users_can_authenticate_using_the_login_screen(): void
    {
        $user = User::factory()->create();

        $response = $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'password',
        ]);

        $response
            ->assertSessionHasNoErrors()
            ->assertRedirect(route('dashboard', absolute: false));

        $this->assertAuthenticated();
    }

    public function test_users_can_not_authenticate_with_invalid_password(): void
    {
        $user = User::factory()->create();

        $response = $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'wrong-password',
        ]);

        $response->assertSessionHasErrorsIn('email');

        $this->assertGuest();
    }

    public function test_users_can_logout(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->post(route('logout'));

        $response->assertRedirect(route('home'));

        $this->assertGuest();
    }

    public function test_the_login_page_says_so_when_a_session_ran_out(): void
    {
        $message = 'Your session has ended';
        $user = User::factory()->create();

        $this->get(route('login'))->assertDontSee($message);
        $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password'])->assertCookie('noodle_signed_in', '1');
        $this->post(route('logout'))->assertCookieExpired('noodle_signed_in');

        // The session is gone, the cookie is not: nobody logged out.
        $this->withCookie('noodle_signed_in', '1')->get(route('login'))->assertSee($message);
        $this->followingRedirects()->from(route('login'))->post(route('login.store'), ['email' => $user->email, 'password' => 'wrong'])
            ->assertOk()->assertSee('role="alert"', false)->assertDontSee($message);
    }
}
