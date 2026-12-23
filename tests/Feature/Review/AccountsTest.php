<?php

namespace Tests\Feature\Review;

use App\Livewire\Settings\Profile;
use App\Livewire\Settings\Security;
use App\Models\AuditEvent;
use App\Models\User;
use App\People\Accounts;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\URL;
use Illuminate\Testing\TestResponse;
use Livewire\Livewire;
use Symfony\Component\Mailer\SentMessage;
use Tests\TestCase;

class AccountsTest extends TestCase
{
    use RefreshDatabase;

    private const PROXY = '10.0.0.1';

    protected function setUp(): void
    {
        // What a deployer behind a proxy would set; the fix must read it (config/trustedproxy.php). Every other test request comes from 127.0.0.1.
        $_SERVER['TRUSTED_PROXIES'] = self::PROXY;

        parent::setUp();
    }

    protected function tearDown(): void
    {
        unset($_SERVER['TRUSTED_PROXIES']);
        Request::setTrustedHosts([]);
        Request::setTrustedProxies([], Request::HEADER_X_FORWARDED_FOR);

        parent::tearDown();
    }

    public function test_a_forged_host_header_never_reaches_the_password_reset_email(): void
    {
        config(['app.url' => 'https://noodle.example']);
        $this->app['env'] = 'production'; // the framework skips host and CSRF checks while testing
        $victim = User::factory()->admin()->create();

        $this->post('https://evil.example/forgot-password', ['email' => $victim->email], ['Sec-Fetch-Site' => 'same-origin']);

        $links = $this->mailTo($victim->email)->filter(
            fn (SentMessage $mail) => str_contains($mail->getOriginalMessage()->getHtmlBody(), 'evil.example/reset-password/'),
        );
        $this->assertCount(0, $links, 'The reset email links to the forged host.');

        // The real address must still work.
        $this->post('https://noodle.example/forgot-password', ['email' => User::factory()->create()->email], ['Sec-Fetch-Site' => 'same-origin'])
            ->assertSessionHasNoErrors()
            ->assertRedirect();
    }

    public function test_resetting_a_password_ends_sessions_open_elsewhere(): void
    {
        $user = User::factory()->create();
        $stolen = $this->signInOnAnotherDevice($user);

        $this->newDevice();
        $this->post(route('password.update'), [
            'token' => Password::createToken($user),
            'email' => $user->email,
            'password' => 'A-new-pass-1!',
            'password_confirmation' => 'A-new-pass-1!',
        ])->assertSessionHasNoErrors();

        $this->newDevice($stolen)->get(route('dashboard'))->assertRedirect(route('login'));
    }

    public function test_changing_a_password_ends_sessions_open_elsewhere(): void
    {
        $user = User::factory()->create();
        $stolen = $this->signInOnAnotherDevice($user);

        $this->newDevice();
        Livewire::actingAs($user)->test(Security::class)
            ->set('current_password', 'password')
            ->set('password', 'A-new-pass-1!')
            ->set('password_confirmation', 'A-new-pass-1!')
            ->call('updatePassword')
            ->assertHasNoErrors();

        $this->newDevice($stolen)->get(route('dashboard'))->assertRedirect(route('login'));
    }

    public function test_an_invitation_works_behind_a_proxy_that_ends_https(): void
    {
        $user = User::factory()->unverified()->create();
        URL::setRequest(Request::create('https://noodle.example')); // how console and queue build links from APP_URL
        $link = Accounts::invitationUrl($user);
        $this->assertStringStartsWith('https://noodle.example/invitations/', $link);

        $this->throughProxy('GET', $link)->assertOk();
    }

    public function test_the_visitors_own_address_is_recorded_behind_a_proxy(): void
    {
        $user = User::factory()->create();

        $this->throughProxy('POST', 'https://noodle.example/login', ['email' => $user->email, 'password' => 'password']);

        $this->assertSame('203.0.113.9', AuditEvent::where('name', 'user.login')->sole()->ip_address);
    }

    public function test_changing_your_email_needs_your_password(): void
    {
        $user = User::factory()->create(['email' => 'owner@example.com']);

        Livewire::actingAs($user)->test(Profile::class)
            ->set('email', 'thief@example.com')
            ->call('updateProfileInformation');

        $this->assertSame('owner@example.com', $user->fresh()->email);
    }

    public function test_the_old_address_is_told_when_an_email_changes(): void
    {
        $user = User::factory()->create(['email' => 'owner@example.com']);
        session(['auth.password_confirmed_at' => time()]);

        $page = Livewire::actingAs($user)->test(Profile::class)->set('email', 'new@example.com');

        if (property_exists(Profile::class, 'current_password')) {
            $page->set('current_password', 'password');
        }

        $page->call('updateProfileInformation')->assertHasNoErrors();

        $this->assertSame('new@example.com', $user->fresh()->email);
        $this->assertNotEmpty($this->mailTo('owner@example.com'));
    }

    /** @return Collection<int, SentMessage> */
    private function mailTo(string $address): Collection
    {
        return Mail::mailer()->getSymfonyTransport()->messages()
            ->filter(fn (SentMessage $mail) => $mail->getEnvelope()->getRecipients()[0]->getAddress() === $address)
            ->values();
    }

    /** Signs in with the real session table and returns that device's session cookie. */
    private function signInOnAnotherDevice(User $user): string
    {
        config(['session.driver' => 'database']);

        $cookie = $this->newDevice()
            ->post(route('login.store'), ['email' => $user->email, 'password' => 'password'])
            ->getCookie(config('session.cookie'))
            ->getValue();

        $this->newDevice()->get(route('dashboard'))->assertRedirect(route('login'));
        $this->newDevice($cookie)->get(route('dashboard'))->assertOk();

        return $cookie;
    }

    /** Forgets everything the last request left in memory, then carries only the given session cookie. */
    private function newDevice(?string $cookie = null): static
    {
        $this->app['session']->forgetDrivers();
        $this->app->forgetInstance('session.store');
        $this->app['auth']->forgetGuards();
        $this->defaultCookies = [];

        return $cookie === null ? $this : $this->withCookie(config('session.cookie'), $cookie);
    }

    /** The proxy takes the visitor's https request and passes it on as plain http. */
    private function throughProxy(string $method, string $url, array $data = []): TestResponse
    {
        return $this->call($method, str_replace('https://', 'http://', $url), $data, server: [
            'REMOTE_ADDR' => self::PROXY,
            'HTTP_X_FORWARDED_FOR' => '203.0.113.9',
            'HTTP_X_FORWARDED_PROTO' => 'https',
        ]);
    }
}
