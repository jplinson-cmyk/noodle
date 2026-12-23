<?php

namespace Tests\Feature\Auth;

use App\Enums\SiteRole;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Tests\TestCase;

class RegistrationTest extends TestCase
{
    use RefreshDatabase;

    private array $form = [
        'name' => 'John Doe',
        'email' => 'Test@Example.com',
        'password' => 'password',
        'password_confirmation' => 'password',
    ];

    public function test_acc_5_closed_registration_answers_404_everywhere(): void
    {
        $this->get(route('register'))->assertNotFound();
        $this->post(route('register.store'), $this->form)->assertNotFound();
        $this->get(route('login'))->assertDontSee(route('register'));
        $this->get(route('home'))->assertDontSee(route('register'));

        $this->assertGuest();
        $this->assertDatabaseCount('users', 0);
    }

    public function test_acc_5_open_registration_works_but_needs_a_verified_email(): void
    {
        Settings::set('registration_open', true);
        Notification::fake();

        $this->get(route('home'))->assertSee(route('register'));
        $this->get(route('register'))->assertOk();
        $this->post(route('register.store'), $this->form)->assertSessionHasNoErrors()->assertRedirect(route('dashboard', absolute: false));

        $user = User::sole();
        $this->assertAuthenticatedAs($user);
        $this->assertSame('test@example.com', $user->email);
        Notification::assertSentTo($user, VerifyEmail::class);
        $this->assertDatabaseHas('audit_events', ['name' => 'user.created', 'subject_id' => $user->id]);

        foreach (['dashboard', 'calendar', 'notifications.index', 'courses.index'] as $route) {
            $this->get(route($route))->assertRedirect(route('verification.notice'));
        }
    }

    public function test_nobody_can_register_as_an_admin(): void
    {
        Settings::set('registration_open', true);

        $this->post(route('register.store'), $this->form + ['site_role' => 'admin', 'email_verified_at' => now()->toDateTimeString()]);

        $this->assertSame(SiteRole::Member, User::sole()->site_role);
        $this->assertNull(User::sole()->email_verified_at);
    }

    public function test_acc_1_an_email_can_be_used_once_whatever_its_case(): void
    {
        Settings::set('registration_open', true);
        User::factory()->create(['email' => 'test@example.com']);

        $this->post(route('register.store'), $this->form)->assertSessionHasErrors('email');
        $this->assertGuest();
    }
}
