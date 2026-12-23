<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use App\Notifications\Profile\ResetPassword;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Laravel\Fortify\Features;
use Tests\TestCase;

class PasswordResetTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->skipUnlessFortifyHas(Features::resetPasswords());
    }

    public function test_reset_password_link_screen_can_be_rendered(): void
    {
        $response = $this->get(route('password.request'));

        $response->assertOk();
    }

    public function test_reset_password_link_can_be_requested(): void
    {
        Notification::fake();

        $user = User::factory()->create();

        $this->post(route('password.request'), ['email' => $user->email]);

        Notification::assertSentTo($user, ResetPassword::class);
    }

    public function test_reset_password_screen_can_be_rendered(): void
    {
        Notification::fake();

        $user = User::factory()->create();

        $this->post(route('password.request'), ['email' => $user->email]);

        Notification::assertSentTo($user, ResetPassword::class, function ($notification) {
            $response = $this->get(route('password.reset', $notification->token));

            $response->assertOk();

            return true;
        });
    }

    public function test_password_can_be_reset_with_valid_token(): void
    {
        Notification::fake();

        $user = User::factory()->create();

        $this->post(route('password.request'), ['email' => $user->email]);

        Notification::assertSentTo($user, ResetPassword::class, function ($notification) use ($user) {
            $response = $this->post(route('password.update'), [
                'token' => $notification->token,
                'email' => $user->email,
                'password' => 'password',
                'password_confirmation' => 'password',
            ]);

            $response
                ->assertSessionHasNoErrors()
                ->assertRedirect(route('login', absolute: false));

            return true;
        });
    }

    public function test_neither_form_shows_whether_an_email_address_has_an_account(): void
    {
        Notification::fake();
        $known = User::factory()->create()->email;

        // The second request for the known address is refused as too soon.
        $asked = array_map(fn (string $email) => $this->from(route('password.request'))
            ->post(route('password.email'), ['email' => $email])
            ->assertRedirect(route('password.request'))->assertSessionHasNoErrors()
            ->getSession()->get('status'), [$known, $known, 'nobody@example.com']);

        $this->assertNotEmpty($asked[0]);
        $this->assertCount(1, array_unique($asked));

        foreach ([$known, 'nobody@example.com'] as $email) {
            $this->post(route('password.update'), [
                'token' => 'wrong', 'email' => $email, 'password' => 'password', 'password_confirmation' => 'password',
            ])->assertSessionHasErrors(['email' => __('passwords.token')]);
        }
    }
}
