<?php

namespace Tests\Feature\Review;

use App\Livewire\Admin\UserEdit;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Facade;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use Livewire\Livewire;
use PragmaRX\Google2FA\Google2FA;
use Tests\TestCase;

/** Two-step sign-in that staff must use: nothing works before it is set up, and somebody with only the password gains nothing. */
class V6TwoStepTest extends TestCase
{
    use RefreshDatabase;

    private const BUTTON = 'Set up two-step sign-in';

    /** @var array<string, array<string, string>> the cookies of each browser */
    private array $cookies = [];

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        config(['session.driver' => 'database', 'auth.timebox_duration' => 0]);
        Notification::fake();
        Settings::set('two_factor_policy', 'staff');
        $this->admin = User::factory()->admin()->create();
    }

    public function test_messages_and_the_bell_wait_for_the_set_up(): void
    {
        Settings::set('two_factor_policy', 'optional');
        $this->logIn('owner');
        $open = $this->go('owner', 'GET', route('home'))->assertOk()->assertSee('messages.icon')->getContent();
        $drawer = $this->act('owner', $open, 'messages.icon', 'show')->assertOk()->json('components.0.effects.html');
        $this->assertStringContainsString('messages.messenger', $drawer);

        Settings::set('two_factor_policy', 'staff');
        $setUp = route('account.two-step');
        // A page from before the rule cannot go on.
        $this->act('owner', $drawer, 'messages.messenger', 'showTab', ['contacts'])->assertRedirect($setUp);
        $this->act('owner', $open, 'notifications.bell', 'show')->assertRedirect($setUp);
        $this->go('owner', 'GET', route('dashboard'))->assertRedirect($setUp);

        $this->confirmPassword('owner');
        foreach ([[route('home'), 200], [$setUp, 200], ['/no-such-page', 404]] as [$page, $status]) {
            $this->go('owner', 'GET', $page)->assertStatus($status)->assertDontSee('messages.icon')->assertDontSee('notifications.bell');
        }
    }

    public function test_only_the_browser_that_started_the_set_up_sees_the_key(): void
    {
        $theirs = $this->startSetUp('thief');

        $this->logIn('owner');
        $this->confirmPassword('owner');
        $this->go('owner', 'GET', route('account.two-step'))->assertOk()->assertSee(self::BUTTON)->assertDontSee($theirs);

        $own = $this->startSetUp('owner');
        $this->assertNotSame($theirs, $own);
        $this->go('thief', 'GET', route('account.two-step'))->assertOk()->assertSee(self::BUTTON)->assertDontSee($own);
    }

    public function test_turning_it_on_ends_every_log_in_without_a_code(): void
    {
        $this->logIn('thief', remember: true);
        $this->finishSetUp('owner');

        $this->go('owner', 'GET', route('dashboard'))->assertOk();
        $this->go('thief', 'GET', route('dashboard'))->assertRedirect(route('login'));
        // Nor does "Keep me logged in" on its own, without the session.
        $this->cookies['thief'] = array_filter($this->cookies['thief'], fn (string $name) => str_starts_with($name, 'remember_'), ARRAY_FILTER_USE_KEY);
        $this->assertNotEmpty($this->cookies['thief']);
        $this->go('thief', 'GET', route('dashboard'))->assertRedirect(route('login'));
    }

    public function test_who_must_use_it_can_move_to_another_phone(): void
    {
        $old = $this->finishSetUp('owner');
        $page = $this->go('owner', 'GET', route('account.two-step'))->assertSee('Use another phone')->assertDontSee('Turn off two-step sign-in')->getContent();

        $this->act('owner', $page, 'accounts.two-step-sign-in', 'turnOff')->assertOk();
        $this->go('owner', 'GET', route('dashboard'))->assertRedirect(route('account.two-step'));
        $this->assertNotSame($old, $this->finishSetUp('owner'));
        $this->go('owner', 'GET', route('dashboard'))->assertOk();
    }

    public function test_the_code_may_hold_a_space_and_a_reset_ends_the_wait_for_it(): void
    {
        $secret = $this->finishSetUp('owner');
        // The next one, because the set-up used the current one, and a code works once.
        $code = substr_replace(app(Google2FA::class)->oathTotp($secret, intdiv(time(), 30) + 1), ' ', 3, 0);

        $this->logIn('phone')->assertRedirect(route('two-factor.login'));
        $this->go('phone', 'POST', route('two-factor.login.store'), ['code' => '000 000'])->assertSessionHasErrors(['code' => 'This code is not right. Wait for the next one and type that. If it keeps failing, set the clock of your phone to automatic.']);
        $this->go('phone', 'POST', route('two-factor.login.store'), ['code' => $code]);
        $this->go('phone', 'GET', route('dashboard'))->assertOk();

        $this->logIn('waiting')->assertRedirect(route('two-factor.login'));
        Livewire::actingAs(User::factory()->admin()->create())->test(UserEdit::class, ['user' => $this->admin])->call('resetTwoStep')->assertHasNoErrors();
        $this->go('waiting', 'POST', route('two-factor.login.store'), ['code' => $code])->assertRedirect(route('login'))->assertSessionHasErrors('email');
    }

    private function logIn(string $browser, bool $remember = false): TestResponse
    {
        return $this->go($browser, 'POST', route('login.store'), ['email' => $this->admin->email, 'password' => 'password'] + ($remember ? ['remember' => 'on'] : []));
    }

    private function confirmPassword(string $browser): void
    {
        $this->go($browser, 'POST', route('password.confirm.store'), ['password' => 'password'])->assertSessionHasNoErrors();
    }

    /** @return string the key this browser sees */
    private function startSetUp(string $browser): string
    {
        if (! isset($this->cookies[$browser])) {
            $this->logIn($browser);
        }

        $this->confirmPassword($browser);
        $page = $this->go($browser, 'GET', route('account.two-step'))->assertOk()->assertSee(self::BUTTON)->getContent();
        $this->act($browser, $page, 'accounts.two-step-sign-in', 'start')->assertOk();
        $secret = decrypt($this->admin->fresh()->two_factor_secret);
        $this->go($browser, 'GET', route('account.two-step'))->assertSee($secret);

        return $secret;
    }

    private function finishSetUp(string $browser): string
    {
        $secret = $this->startSetUp($browser);
        $page = $this->go($browser, 'GET', route('account.two-step'))->getContent();
        $this->act($browser, $page, 'accounts.two-step-sign-in', 'confirm', [], ['code' => app(Google2FA::class)->getCurrentOtp($secret)])->assertOk();
        $this->assertTrue($this->admin->fresh()->hasEnabledTwoFactorAuthentication());

        return $secret;
    }

    /**
     * What an open page sends when somebody clicks in it.
     *
     * @param  list<mixed>  $params
     * @param  array<string, mixed>  $fields
     */
    private function act(string $browser, string $page, string $component, string $method, array $params = [], array $fields = []): TestResponse
    {
        preg_match('/wire:snapshot="([^"]*'.preg_quote($component).'[^"]*)"/', $page, $snapshot);

        return $this->go($browser, 'POST', app('livewire')->getUpdateUri(), [], json_encode(['components' => [[
            'snapshot' => html_entity_decode($snapshot[1], ENT_QUOTES), 'updates' => (object) $fields, 'calls' => [['method' => $method, 'params' => $params, 'metadata' => (object) []]],
        ]]]));
    }

    /** A request with only the cookies of that browser, and nothing left of the request before. */
    private function go(string $browser, string $method, string $url, array $data = [], ?string $json = null): TestResponse
    {
        auth()->forgetGuards();
        $this->app['session']->forgetDrivers();
        foreach (['session.store', 'redirect', 'auth.driver'] as $name) {
            $this->app->forgetInstance($name);
            Facade::clearResolvedInstance($name);
        }
        $this->app->forgetScopedInstances();
        foreach (Route::getRoutes() as $route) {
            $route->flushController();
        }
        Livewire::flushState();

        $response = $this->call($method, $url, $data, $this->cookies[$browser] ?? [], [], $this->transformHeadersToServerVars($json === null ? [] : ['X-Livewire' => '1', 'Content-Type' => 'application/json']), $json);
        foreach ($response->headers->getCookies() as $cookie) {
            $this->cookies[$browser][$cookie->getName()] = $cookie->getValue();
        }

        return $response;
    }
}
