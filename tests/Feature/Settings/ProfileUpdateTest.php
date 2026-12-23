<?php

namespace Tests\Feature\Settings;

use App\Enums\SiteRole;
use App\Livewire\Settings\Profile;
use App\Models\User;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Livewire\Exceptions\MethodNotFoundException;
use Livewire\Exceptions\PublicPropertyNotFoundException;
use Livewire\Livewire;
use Tests\TestCase;

class ProfileUpdateTest extends TestCase
{
    use RefreshDatabase;

    public function test_profile_page_is_displayed(): void
    {
        $this->actingAs($user = User::factory()->create());

        $this->get('/settings/profile')->assertOk();
    }

    public function test_profile_information_can_be_updated(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user);

        $response = Livewire::test(Profile::class)
            ->set('name', 'Test User')
            ->set('email', 'test@example.com')
            ->set('current_password', 'password')
            ->call('updateProfileInformation');

        $response->assertHasNoErrors();

        $user->refresh();

        $this->assertEquals('Test User', $user->name);
        $this->assertEquals('test@example.com', $user->email);
        $this->assertNull($user->email_verified_at);
    }

    public function test_email_is_stored_in_lowercase_so_the_user_can_still_log_in(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user);

        Livewire::test(Profile::class)
            ->set('name', 'Test User')
            ->set('email', 'Test@Example.com')
            ->set('current_password', 'password')
            ->call('updateProfileInformation')
            ->assertHasNoErrors();

        $this->assertEquals('test@example.com', $user->refresh()->email);

        $this->post(route('logout'));

        $this->post(route('login.store'), [
            'email' => 'Test@Example.com',
            'password' => 'password',
        ]);

        $this->assertAuthenticatedAs($user);
    }

    public function test_email_must_be_unique_regardless_of_case(): void
    {
        User::factory()->create(['email' => 'taken@example.com']);

        $this->actingAs(User::factory()->create());

        Livewire::test(Profile::class)
            ->set('name', 'Test User')
            ->set('email', 'Taken@Example.com')
            ->call('updateProfileInformation')
            ->assertHasErrors(['email']);
    }

    public function test_email_verification_status_is_unchanged_when_email_address_is_unchanged(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user);

        $response = Livewire::test(Profile::class)
            ->set('name', 'Test User')
            ->set('email', $user->email)
            ->call('updateProfileInformation');

        $response->assertHasNoErrors();

        $this->assertNotNull($user->refresh()->email_verified_at);
    }

    public function test_timezone_and_email_choice_are_saved(): void
    {
        $user = User::factory()->create();

        Livewire::actingAs($user)->test(Profile::class)
            ->set('timezone', 'Asia/Karachi')
            ->set('email_notifications', false)
            ->call('updateProfileInformation')
            ->assertHasNoErrors();

        $this->assertSame('Asia/Karachi', $user->refresh()->timezone);
        $this->assertFalse($user->email_notifications);

        Livewire::test(Profile::class)->set('timezone', '')->call('updateProfileInformation')->assertHasNoErrors();
        $this->assertNull($user->refresh()->timezone);

        Livewire::test(Profile::class)->set('timezone', 'Mars/Base')->call('updateProfileInformation')->assertHasErrors('timezone');
    }

    public function test_acc_6_a_new_email_must_be_confirmed_before_going_on(): void
    {
        Notification::fake();
        $user = User::factory()->create();

        Livewire::actingAs($user)->test(Profile::class)->set('email', 'new@example.com')
            ->set('current_password', 'password')->call('updateProfileInformation');

        Notification::assertSentTo($user, VerifyEmail::class);
        $this->get(route('dashboard'))->assertRedirect(route('verification.notice'));
    }

    public function test_a_new_email_needs_the_current_password(): void
    {
        Notification::fake();
        $user = User::factory()->create(['email' => 'owner@example.com']);

        $page = Livewire::actingAs($user)->test(Profile::class)
            ->set('email', 'attacker@example.com')
            ->call('updateProfileInformation')
            ->assertHasErrors(['current_password' => 'required']);

        $page->set('current_password', 'wrong-password')
            ->call('updateProfileInformation')
            ->assertHasErrors(['current_password' => 'current_password'])
            ->assertSet('current_password', '');

        $this->assertSame('owner@example.com', $user->fresh()->email);
        Notification::assertNothingSent();
    }

    public function test_confirmation_emails_are_limited_however_they_are_asked_for(): void
    {
        Notification::fake();
        $user = User::factory()->unverified()->create();
        $page = Livewire::actingAs($user)->test(Profile::class);

        foreach (range(1, 7) as $i) {
            $page->call('resendVerificationNotification');
        }

        $page->assertHasErrors('email');
        Notification::assertSentToTimes($user, VerifyEmail::class, 6);

        $change = fn () => $page->set('email', 'new@example.com')->set('current_password', 'password')->call('updateProfileInformation');

        $change()->assertHasErrors('email');
        Notification::assertSentToTimes($user, VerifyEmail::class, 6);

        $this->travel(61)->seconds();
        $change()->assertHasNoErrors();
        Notification::assertSentToTimes($user, VerifyEmail::class, 7);
    }

    public function test_must_not_change_own_role_or_state(): void
    {
        $user = User::factory()->create();

        foreach (['site_role' => 'admin', 'suspended_at' => null, 'user' => 1] as $property => $value) {
            try {
                Livewire::actingAs($user)->test(Profile::class)->set($property, $value);
                $this->fail("The profile accepted [{$property}].");
            } catch (PublicPropertyNotFoundException) {
                $this->assertSame(SiteRole::Member, $user->fresh()->site_role);
            }
        }
    }

    public function test_must_not_offer_or_allow_deleting_your_own_account(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->get(route('profile.edit'))->assertOk()->assertDontSee('Delete');

        try {
            Livewire::test(Profile::class)->call('deleteUser');
            $this->fail('The profile has a delete action.');
        } catch (MethodNotFoundException) {
            $this->assertNotNull($user->fresh());
        }
    }
}
