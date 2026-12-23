<?php

namespace Tests\Feature\Review;

use App\Livewire\Accounts\ChangePassword;
use App\Livewire\Accounts\TwoStepSignIn;
use App\Livewire\Admin\UserEdit;
use App\Livewire\Settings\Profile;
use App\Livewire\Settings\Security;
use App\Models\SitePolicy;
use App\Models\User;
use App\Notifications\Profile\ResetPassword;
use App\Notifications\Profile\SignInChanged;
use App\People\Accounts;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\ChannelManager;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Testing\TestResponse;
use Livewire\Livewire;
use Symfony\Component\Mailer\Exception\TransportException;
use Tests\TestCase;

/** Guessing passwords, and what somebody who knows only an old one can do. */
class V3SignInTest extends TestCase
{
    use RefreshDatabase;

    private const NEW = 'A-new-one-77';

    protected function setUp(): void
    {
        parent::setUp();
        Notification::fake();
        config(['auth.timebox_duration' => 0]); // hundreds of wrong tries, without the wait after each
    }

    public function test_wrong_tries_for_one_account_are_limited_wherever_they_come_from(): void
    {
        $user = User::factory()->create();
        $this->logIn($user->email, 'password', '198.51.100.1')->assertRedirect();
        $this->post(route('logout'));

        foreach (range(1, 100) as $n) {
            $this->logIn($user->email, 'wrong', "203.0.113.{$n}")->assertSessionHasErrors('email');
        }

        $this->logIn($user->email, 'password', '203.0.113.200')->assertTooManyRequests();
        $this->assertGuest();

        // The attack does not lock the person out where they logged in before, and it ends after an hour.
        $this->logIn($user->email, 'password', '198.51.100.1')->assertRedirect();
        $this->assertAuthenticatedAs($user);
        $this->post(route('logout'));
        $this->travel(61)->minutes();
        $this->logIn($user->email, 'password', '203.0.113.200')->assertRedirect();
        $this->assertAuthenticatedAs($user);
    }

    public function test_one_address_cannot_try_a_password_on_every_account(): void
    {
        [$victim, $regular] = User::factory()->count(2)->create();
        $this->logIn($regular->email, 'password', '198.51.100.1')->assertRedirect();
        $this->post(route('logout'));

        foreach (range(1, 300) as $n) {
            $this->logIn("person{$n}@example.com", 'password', '198.51.100.1')->assertSessionHasErrors('email');
        }

        $this->logIn($victim->email, 'password', '198.51.100.1')->assertTooManyRequests();
        $this->assertGuest();
        $this->logIn($regular->email, 'password', '198.51.100.1')->assertRedirect();
        $this->assertAuthenticatedAs($regular);
    }

    public function test_right_passwords_do_not_use_up_the_limit_of_an_address(): void
    {
        foreach (User::factory()->count(3)->create() as $user) {
            $this->logIn($user->email, 'password', '198.51.100.1')->assertRedirect();
            $this->post(route('logout'));
        }

        $this->assertSame(300, app('Illuminate\Cache\RateLimiter')->remaining(md5('loginaddress|198.51.100.1'), 300));
    }

    public function test_an_open_session_cannot_be_used_to_guess_the_password(): void
    {
        $user = User::factory()->create(['email' => 'owner@example.com']);
        $change = fn (string $current) => Livewire::actingAs($user)->test(Security::class)
            ->set(['current_password' => $current, 'password' => self::NEW, 'password_confirmation' => self::NEW])->call('updatePassword');

        foreach (range(1, 5) as $n) {
            $change("wrong-{$n}")->assertHasErrors(['current_password' => 'current_password']);
        }

        $change('password')->assertHasErrors('current_password');
        // The same count on every page that asks for it.
        Livewire::actingAs($user)->test(Profile::class)->set(['email' => 'thief@example.com', 'current_password' => 'password'])
            ->call('updateProfileInformation')->assertHasErrors('current_password');
        $this->assertSame('owner@example.com', $user->fresh()->email);

        $this->travel(16)->minutes();
        $change('password')->assertHasNoErrors();
    }

    public function test_password_links_are_limited_for_one_visitor(): void
    {
        $user = User::factory()->create();
        $ask = fn (string $email) => $this->post(route('password.email'), ['email' => $email]);

        foreach (range(1, 5) as $n) {
            $ask($user->email)->assertSessionHasNoErrors()->assertRedirect();
            $this->travel(61)->seconds();
        }

        $ask($user->email)->assertTooManyRequests();
        $ask(strtoupper($user->email))->assertTooManyRequests();
        Notification::assertSentToTimes($user, ResetPassword::class, 5);

        foreach (range(1, 55) as $n) {
            $ask("person{$n}@example.com")->assertRedirect();
        }

        $ask('one.more@example.com')->assertTooManyRequests();
        $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.9'])->post(route('password.email'), ['email' => $user->email])->assertRedirect();
        $this->post(route('password.email'), ['email' => ['a']])->assertSessionHasErrors('email');
    }

    public function test_a_mail_server_that_fails_does_not_show_who_has_an_account(): void
    {
        $this->app->forgetInstance(ChannelManager::class); // the real one, not the fake
        Exceptions::fake();
        config(['mail.default' => 'broken', 'mail.mailers.broken' => ['transport' => 'smtp', 'host' => '127.0.0.1', 'port' => 1, 'timeout' => 1]]);
        $ask = fn (string $email) => $this->from(route('password.request'))->post(route('password.email'), ['email' => $email])
            ->assertRedirect(route('password.request'))->getSession()->get('status');

        $this->assertSame($ask('nobody@example.com'), $ask(User::factory()->create()->email));
        Exceptions::assertReported(TransportException::class);
    }

    public function test_the_old_password_alone_cannot_choose_the_new_one(): void
    {
        config(['mail.default' => 'smtp']);
        $user = User::factory()->create(['created_at' => now()->subYear()]);
        $user->forceFill(['must_change_password' => true])->save();
        $input = ['password' => self::NEW, 'password_confirmation' => self::NEW];

        $this->logIn($user->email, 'password');
        $this->get(route('dashboard'))->assertRedirect(route('account.password'));
        $this->get(route('account.password'))->assertOk()->assertSee('Send me the link')->assertDontSee('Current password');
        Livewire::test(ChangePassword::class)->set(['current_password' => 'password', ...$input])->call('save')->assertForbidden();
        $this->assertTrue($user->fresh()->must_change_password);

        Livewire::test(ChangePassword::class)->call('sendLink')->assertRedirect(route('login'));
        $this->assertGuest();

        $token = null;
        Notification::assertSentTo($user, ResetPassword::class, function (ResetPassword $link) use (&$token) {
            $token = $link->token;

            return true;
        });
        $this->post(route('password.update'), ['token' => $token, 'email' => $user->email, ...$input])->assertSessionHasNoErrors();
        $this->assertFalse($user->fresh()->must_change_password);
        $this->logIn($user->email, self::NEW);
        $this->get(route('dashboard'))->assertOk();
    }

    public function test_a_first_password_from_an_administrator_still_works_without_the_email(): void
    {
        config(['mail.default' => 'smtp']);
        $user = User::factory()->create(); // the address was filled in with the account, nobody ever confirmed it
        $user->forceFill(['must_change_password' => true])->save();

        Livewire::actingAs($user)->test(ChangePassword::class)->assertSee('Current password')
            ->set(['current_password' => 'password', 'password' => self::NEW, 'password_confirmation' => self::NEW])->call('save')->assertHasNoErrors();
        $this->assertFalse($user->fresh()->must_change_password);
    }

    public function test_who_must_change_the_password_or_set_up_two_steps_reaches_no_other_account_page(): void
    {
        $user = User::factory()->create();
        $user->forceFill(['must_change_password' => true])->save();
        $this->actingAs($user)->withSession(['auth.password_confirmed_at' => time()]);

        // A stranger with the old password would set up their own two-step sign-in, or take the copy of the data.
        foreach (['account.two-step', 'account.data', 'account.details'] as $page) {
            $this->get(route($page))->assertRedirect(route('account.password'));
        }

        $user->forceFill(['must_change_password' => false])->save();
        Settings::set('two_factor_policy', 'everyone');
        $this->get(route('account.data'))->assertRedirect(route('account.two-step'));
        $this->get(route('account.two-step'))->assertOk();

        // Who does not agree to a policy can still ask for their data.
        Settings::set('two_factor_policy', 'optional');
        SitePolicy::factory()->create();
        $this->get(route('dashboard'))->assertRedirect(route('policies.agree'));
        $this->get(route('account.data'))->assertOk();
    }

    public function test_a_password_is_never_cut_off_without_saying_so(): void
    {
        Settings::set('password_min_length', 12);
        Settings::set('password_check_breached', false);
        $user = User::factory()->create();
        $change = fn (string $new) => Livewire::actingAs($user)->test(Security::class)
            ->set(['current_password' => 'password', 'password' => $new, 'password_confirmation' => $new])->call('updatePassword');

        $change('Aa1!'.str_repeat('x', 69))->assertHasErrors('password');
        $change('Aa1!'.str_repeat('é', 35))->assertHasErrors('password');
        $change('Aa1!'.str_repeat('x', 68))->assertHasNoErrors();
    }

    public function test_the_registration_form_cannot_be_asked_about_a_list_of_addresses(): void
    {
        Settings::set('registration_open', true);
        $known = User::factory()->create()->email;
        $ask = fn () => $this->post(route('register.store'), ['name' => 'Ann', 'email' => $known, 'password' => self::NEW, 'password_confirmation' => self::NEW]);

        foreach (range(1, 300) as $n) {
            $ask();
        }

        $ask()->assertSessionHasErrors(['email' => 'Too many new accounts were made from your network. Try again in an hour.']);
    }

    public function test_people_hear_about_a_change_of_their_password_or_two_step_sign_in(): void
    {
        $user = User::factory()->create();
        $token = Password::createToken($user);
        $input = ['password' => self::NEW, 'password_confirmation' => self::NEW];

        Livewire::actingAs($user)->test(Security::class)->set(['current_password' => 'password', ...$input])->call('updatePassword')->assertHasNoErrors();
        Notification::assertSentToTimes($user, SignInChanged::class, 1);
        $this->assertFalse(Password::tokenExists($user, $token), 'A link from before the change still works.');

        auth()->logout();
        $this->post(route('password.update'), ['token' => Password::createToken($user), 'email' => $user->email, ...$input])->assertSessionHasNoErrors();
        Notification::assertSentToTimes($user, SignInChanged::class, 2);

        $twoStep = ['two_factor_secret' => encrypt('JBSWY3DPEHPK3PXP'), 'two_factor_recovery_codes' => encrypt('["one"]'), 'two_factor_confirmed_at' => now()];
        $user->refresh()->forceFill($twoStep)->save();
        Livewire::actingAs($user)->test(TwoStepSignIn::class)->call('turnOff');
        Notification::assertSentToTimes($user, SignInChanged::class, 3);

        $user->forceFill($twoStep)->save();
        Livewire::actingAs(User::factory()->admin()->create())->test(UserEdit::class, ['user' => $user])->call('resetTwoStep');
        Notification::assertSentToTimes($user, SignInChanged::class, 4);
        $this->assertStringContainsString('Two-step sign-in was turned off', implode(' ', (new SignInChanged('Two-step sign-in was turned off'))->toMail($user)->introLines));

        // Not when somebody joins, or gets a new invitation.
        auth()->logout();
        $invited = User::factory()->unverified()->create();
        Accounts::resendInvitation($invited);
        $this->post(Accounts::invitationUrl($invited), $input)->assertSessionHasNoErrors();
        Notification::assertNotSentTo($invited, SignInChanged::class);
    }

    private function logIn(string $email, string $password, string $from = '127.0.0.1'): TestResponse
    {
        return $this->withServerVariables(['REMOTE_ADDR' => $from])->post(route('login.store'), ['email' => $email, 'password' => $password]);
    }
}
