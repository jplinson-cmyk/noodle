<?php

namespace Tests\Feature\Review;

use App\Livewire\Accounts\ChangePassword;
use App\Livewire\Accounts\TwoStepSignIn;
use App\Livewire\Admin\People\UploadUsers;
use App\Livewire\Settings\Security;
use App\Models\AuditEvent;
use App\Models\User;
use App\Notifications\Profile\ResetPassword;
use App\Notifications\Profile\SignInChanged;
use App\People\Accounts;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Notifications\SendQueuedNotifications;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Livewire\Livewire;
use PragmaRX\Google2FA\Google2FA;
use Symfony\Component\Mailer\Exception\TransportException;
use Tests\TestCase;

/** An old password, an open page and a lost password: what each of them still allows. */
class V5SignInTest extends TestCase
{
    use RefreshDatabase;

    private const NEW = 'A-new-one-77';

    private const SECRET = 'JBSWY3DPEHPK3PXP';

    protected function setUp(): void
    {
        parent::setUp();
        config(['auth.timebox_duration' => 0]); // many wrong tries, without the wait after each
    }

    public function test_the_old_password_cannot_move_the_account_to_another_address(): void
    {
        Notification::fake();
        $user = User::factory()->create(['created_at' => now()->subYear()]);
        Accounts::update($user, $user->name, 'corrected@example.com');
        $this->logIn($user->email, 'password');
        $page = $this->get(route('profile.edit'))->assertOk()->getContent();

        $user->forceFill(['must_change_password' => true])->save();
        auth()->forgetGuards();

        $this->get(route('profile.edit'))->assertRedirect(route('account.password'));
        $this->livewire($page, 'settings.profile', ['method' => 'updateProfileInformation', 'params' => [], 'metadata' => []])->assertRedirect(route('account.password'));

        // Confirming the corrected address stays possible, and comes first.
        $this->get(route('account.password'))->assertRedirect(route('verification.notice'));
        $this->get(route('verification.notice'))->assertOk()->assertSee('Send the link again')->assertDontSee('Change my email address');
        $this->post(route('verification.send'))->assertSessionHas('status', 'verification-link-sent');
    }

    public function test_the_page_that_asks_for_the_password_uses_the_same_count_of_wrong_ones(): void
    {
        $user = User::factory()->create();
        $confirm = fn (string $password) => $this->actingAs($user)->post(route('password.confirm.store'), ['password' => $password]);

        foreach (range(1, 5) as $n) {
            $confirm("wrong-{$n}")->assertSessionHasErrors('password');
        }

        $this->travel(2)->minutes(); // past Fortify's own limit for one minute
        $confirm('password')->assertSessionHasErrors('password')->assertSessionMissing('auth.password_confirmed_at');
        Livewire::actingAs($user)->test(Security::class)
            ->set(['current_password' => 'password', 'password' => self::NEW, 'password_confirmation' => self::NEW])
            ->call('updatePassword')->assertHasErrors('current_password');

        $this->travel(14)->minutes();
        $confirm('')->assertSessionHasErrors('password');
        $confirm('password')->assertSessionHasNoErrors()->assertSessionHas('auth.password_confirmed_at');
    }

    public function test_a_page_left_open_does_not_keep_somebody_logged_in(): void
    {
        Settings::set('session_timeout_minutes', 30);
        $this->logIn(User::factory()->create()->email, 'password');
        $page = $this->get(route('dashboard'))->assertOk()->assertSee('X-Noodle-Active', false)->getContent();
        $poll = fn (array $headers = []) => $this->livewire($page, 'notifications.bell', ['method' => '$refresh', 'params' => [], 'metadata' => ['type' => 'poll']], $headers);

        $this->travel(20)->minutes();
        $poll()->assertOk();
        $this->travel(9)->minutes();
        // Somebody is typing on this page.
        $poll(['X-Noodle-Active' => '1'])->assertOk();
        $this->travel(29)->minutes();
        $this->livewire($page, 'notifications.bell', ['method' => '$refresh', 'params' => [], 'metadata' => []])->assertOk();
        $this->travel(29)->minutes();
        $poll()->assertOk();

        $this->travel(2)->minutes();
        $poll()->assertRedirect(route('login'));
        $this->assertGuest();

        // How Livewire tells the server that wire:poll makes a call. Without it every open page counts as activity again.
        $this->assertStringContainsString('setNextActionMetadata({ type: "poll" })', file_get_contents(base_path('vendor/livewire/livewire/dist/livewire.esm.js')));
    }

    public function test_an_upload_of_people_does_not_stop_because_nobody_clicks(): void
    {
        Storage::fake('local');
        Notification::fake();
        $upload = Livewire::actingAs(User::factory()->admin()->create())->test(UploadUsers::class)
            ->set('file', UploadedFile::fake()->createWithContent('people.csv', "email,name\none@example.com,One\n"))->call('preview')->call('start');

        $this->travel(20)->minutes();
        $upload->call('importNext')->assertSet('step', 'done');
        $this->assertSame(now()->timestamp, session('active_at'));
    }

    public function test_the_email_with_a_password_link_goes_through_the_queue(): void
    {
        Queue::fake();
        config(['mail.default' => 'smtp']);
        $user = User::factory()->create(['created_at' => now()->subYear()]);
        $sent = fn (SendQueuedNotifications $job) => $job->notification instanceof ResetPassword && $job->shouldBeEncrypted;

        $this->post(route('password.email'), ['email' => $user->email])->assertSessionHasNoErrors();
        Queue::assertPushed(SendQueuedNotifications::class, $sent);

        $this->travel(2)->minutes();
        $user->forceFill(['must_change_password' => true])->save();
        Livewire::actingAs($user)->test(ChangePassword::class)->call('sendLink')->assertRedirect(route('login'));
        $this->assertCount(2, Queue::pushed(SendQueuedNotifications::class, $sent));
    }

    public function test_a_new_password_through_a_link_ends_the_count_of_wrong_ones(): void
    {
        Notification::fake();
        $user = User::factory()->create();

        foreach (range(1, 100) as $n) {
            $this->logIn($user->email, 'wrong', '203.0.113.'.$n % 20)->assertSessionHasErrors('email');
        }

        $this->logIn($user->email, 'password', '203.0.113.1')->assertTooManyRequests();
        $this->logIn($user->email, 'password', '203.0.113.200')->assertTooManyRequests();

        $this->reset($user, '203.0.113.1');
        $this->logIn($user->email, self::NEW, '203.0.113.1')->assertRedirect();
        $this->assertAuthenticatedAs($user);
    }

    public function test_a_mail_server_that_fails_gives_a_message(): void
    {
        Exceptions::fake();
        config(['mail.default' => 'broken', 'mail.mailers.broken' => ['transport' => 'smtp', 'host' => '127.0.0.1', 'port' => 1, 'timeout' => 1]]);
        $user = User::factory()->create(['created_at' => now()->subYear()]);
        $user->forceFill(['must_change_password' => true])->save();

        $page = Livewire::actingAs($user)->test(ChangePassword::class)->call('sendLink')
            ->assertHasErrors('link')->assertSee('The email could not be sent.')->assertNoRedirect();
        $this->assertAuthenticatedAs($user);
        Exceptions::assertReported(TransportException::class);

        // The next try at once really sends it.
        config(['mail.default' => 'broken', 'mail.mailers.broken' => ['transport' => 'array']]);
        app('mail.manager')->forgetMailers();
        $page->call('sendLink')->assertHasNoErrors()->assertRedirect(route('login'));
        $this->assertCount(1, app('mail.manager')->mailer('broken')->getSymfonyTransport()->messages());
    }

    public function test_a_log_in_that_waits_for_its_code_ends_when_the_password_changes(): void
    {
        $user = $this->withTwoStep();
        $code = ['code' => app(Google2FA::class)->getCurrentOtp(self::SECRET)];

        $this->logIn($user->email, 'password')->assertRedirect(route('two-factor.login'));
        $user->update(['password' => self::NEW]);
        $this->post(route('two-factor.login.store'), $code)->assertRedirect(route('login'))->assertSessionHasErrors('email');
        $this->assertGuest();

        $this->logIn($user->email, self::NEW)->assertRedirect(route('two-factor.login'));
        $this->get(route('two-factor.login'))->assertOk();
        $user->update(['password' => self::NEW.'8']);
        $this->get(route('two-factor.login'))->assertRedirect(route('login'));

        $this->logIn($user->email, self::NEW.'8');
        $this->post(route('two-factor.login.store'), $code)->assertSessionHasNoErrors();
        $this->assertAuthenticatedAs($user);
    }

    public function test_a_used_password_link_confirms_the_address(): void
    {
        Notification::fake();
        $new = User::factory()->unverified()->create();
        $old = User::factory()->create(['email_verified_at' => '2026-01-02 03:04:05']);

        $this->reset($new);
        $this->reset($old);

        $this->assertNotNull($new->fresh()->email_verified_at);
        $this->assertSame('2026-01-02 03:04:05', $old->fresh()->email_verified_at->toDateTimeString());
    }

    public function test_recovery_codes_that_are_made_or_shown_leave_a_trace(): void
    {
        Notification::fake();
        $user = $this->withTwoStep();
        $page = Livewire::actingAs($user)->test(TwoStepSignIn::class);

        $page->call('revealCodes')->assertSee('recovery-one');
        Notification::assertNothingSent();
        $page->call('newCodes')->assertDontSee('recovery-one');
        Notification::assertSentToTimes($user, SignInChanged::class, 1);
        $this->assertSame(['user.two_step_codes_shown', 'user.two_step_codes_made'], AuditEvent::where('user_id', $user->id)->orderBy('id')->pluck('name')->all());
    }

    private function logIn(string $email, string $password, string $from = '127.0.0.1'): TestResponse
    {
        return $this->withServerVariables(['REMOTE_ADDR' => $from])->post(route('login.store'), ['email' => $email, 'password' => $password]);
    }

    private function reset(User $user, string $from = '127.0.0.1'): void
    {
        $this->withServerVariables(['REMOTE_ADDR' => $from])->post(route('password.update'), [
            'token' => Password::createToken($user), 'email' => $user->email, 'password' => self::NEW, 'password_confirmation' => self::NEW,
        ])->assertSessionHasNoErrors();
    }

    private function withTwoStep(): User
    {
        $user = User::factory()->create();
        $user->forceFill([
            'two_factor_secret' => encrypt(self::SECRET), 'two_factor_recovery_codes' => encrypt('["recovery-one"]'), 'two_factor_confirmed_at' => now(),
        ])->save();

        return $user;
    }

    /**
     * A real request from an open page, because Livewire::test() skips the web middleware.
     *
     * @param  array<string, mixed>  $call
     * @param  array<string, string>  $headers
     */
    private function livewire(string $page, string $component, array $call, array $headers = []): TestResponse
    {
        preg_match('/wire:snapshot="([^"]*'.preg_quote($component).'[^"]*)"/', $page, $snapshot);
        // Nothing is left of the request before, as on a server: the person comes from the session, and Livewire checks the page again.
        auth()->forgetGuards();
        Livewire::flushState();

        return $this->postJson(app('livewire')->getUpdateUri(), ['components' => [[
            'snapshot' => html_entity_decode($snapshot[1], ENT_QUOTES), 'updates' => [], 'calls' => [$call],
        ]]], ['Accept' => '*/*', 'X-Livewire' => '1', ...$headers]);
    }
}
