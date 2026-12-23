<?php

namespace Tests\Feature\AdminPeople;

use App\Accounts\CustomFields;
use App\Livewire\Accounts\AgreePolicies;
use App\Livewire\Accounts\ChangePassword;
use App\Livewire\Accounts\MoreDetails;
use App\Livewire\Accounts\TwoStepSignIn;
use App\Livewire\Admin\People\PolicyForm;
use App\Livewire\Admin\People\PolicyList;
use App\Models\AuditEvent;
use App\Models\ProfileField;
use App\Models\SitePolicy;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\ViewErrorBag;
use Livewire\Livewire;
use PragmaRX\Google2FA\Google2FA;
use Tests\TestCase;

class AccountStepsTest extends TestCase
{
    use RefreshDatabase;

    private function withTwoStep(User $user): string
    {
        $secret = app(Google2FA::class)->generateSecretKey();
        $user->forceFill([
            'two_factor_secret' => encrypt($secret),
            'two_factor_recovery_codes' => encrypt(json_encode(['recovery-one', 'recovery-two'])),
            'two_factor_confirmed_at' => now(),
        ])->save();

        return $secret;
    }

    public function test_a_forced_password_change_comes_before_anything_else(): void
    {
        $user = User::factory()->create();
        $user->forceFill(['must_change_password' => true])->save();
        $this->actingAs($user);

        $this->get(route('dashboard'))->assertRedirect(route('account.password'));
        $this->getJson(route('dashboard'))->assertForbidden();
        $this->get(route('account.password'))->assertOk();

        $form = Livewire::test(ChangePassword::class);
        $form->set('current_password', 'password')->set('password', 'password')->set('password_confirmation', 'password')
            ->call('save')->assertHasErrors('password');
        $form->set('current_password', 'password')->set('password', 'A-new-one-77')->set('password_confirmation', 'A-new-one-77')
            ->call('save')->assertHasNoErrors();

        $this->assertFalse($user->fresh()->must_change_password);
        $this->assertTrue(Hash::check('A-new-one-77', $user->fresh()->password));

        // Livewire::test() skips the middleware that keeps this device signed in, so sign in again.
        $this->flushSession()->actingAs($user->fresh())->get(route('dashboard'))->assertOk();
    }

    public function test_only_a_new_password_ends_the_request_for_one(): void
    {
        $user = User::factory()->create();
        $user->forceFill(['password' => Hash::make('password', ['rounds' => 4]), 'must_change_password' => true])->save();
        // The site now makes stronger hashes, so signing in hashes the same password again.
        Hash::setRounds(5);
        $before = $user->fresh()->password;

        $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password']);
        $this->assertAuthenticatedAs($user);
        $this->assertNotSame($before, $user->fresh()->password);
        $this->assertTrue($user->fresh()->must_change_password);
        $this->post(route('logout'));

        $this->post(route('password.update'), [
            'token' => Password::createToken($user), 'email' => $user->email,
            'password' => 'A-new-one-77', 'password_confirmation' => 'A-new-one-77',
        ])->assertSessionHasNoErrors();
        $this->assertFalse($user->fresh()->must_change_password);
    }

    public function test_someone_sets_up_two_step_sign_in_and_uses_it(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user)->get(route('account.two-step'))->assertRedirect(route('password.confirm'));
        $this->withSession(['auth.password_confirmed_at' => time()])->get(route('account.two-step'))->assertOk();

        $page = Livewire::test(TwoStepSignIn::class)->call('start')->assertOk();
        $page->set('code', '000000')->call('confirm')->assertHasErrors('code');
        $this->assertFalse($user->fresh()->hasEnabledTwoFactorAuthentication());

        $secret = decrypt($user->fresh()->two_factor_secret);
        $page->set('code', app(Google2FA::class)->getCurrentOtp($secret))->call('confirm')->assertHasNoErrors()
            ->assertSee($user->fresh()->recoveryCodes()[0]);
        $this->assertTrue($user->fresh()->hasEnabledTwoFactorAuthentication());

        $page->call('turnOff');
        $this->assertNull($user->fresh()->two_factor_secret);
    }

    public function test_signing_in_asks_for_the_code_or_a_recovery_code_once(): void
    {
        $user = User::factory()->create();
        $secret = $this->withTwoStep($user);
        $signIn = fn () => $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password']);

        $signIn()->assertRedirect(route('two-factor.login'));
        $this->assertGuest();
        $this->get(route('two-factor.login'))->assertOk();
        $this->post(route('two-factor.login.store'), ['code' => '000000'])->assertSessionHasErrors('code');
        $this->assertGuest();

        $signIn();
        $this->post(route('two-factor.login.store'), ['code' => app(Google2FA::class)->getCurrentOtp($secret)])->assertRedirect();
        $this->assertAuthenticatedAs($user);
        $this->post(route('logout'));

        $signIn();
        $this->post(route('two-factor.login.store'), ['recovery_code' => 'recovery-one'])->assertRedirect();
        $this->assertAuthenticatedAs($user);
        $this->post(route('logout'));

        $signIn();
        $this->post(route('two-factor.login.store'), ['recovery_code' => 'recovery-one'])->assertSessionHasErrors('recovery_code');
        $this->assertGuest();
    }

    public function test_the_challenge_needs_the_password_first(): void
    {
        $this->withTwoStep(User::factory()->create());

        $this->get(route('two-factor.login'))->assertRedirect(route('login'));
        $this->post(route('two-factor.login.store'), ['recovery_code' => 'recovery-one']);
        $this->assertGuest();
    }

    public function test_an_admin_can_require_two_step_sign_in_for_staff(): void
    {
        Settings::set('two_factor_policy', 'staff');
        $admin = User::factory()->admin()->create();

        $this->actingAs($admin)->get(route('dashboard'))->assertRedirect(route('account.two-step'));
        $this->actingAs(User::factory()->create())->get(route('dashboard'))->assertOk();

        $this->withTwoStep($admin);
        $this->actingAs($admin->fresh())->get(route('dashboard'))->assertOk();
        // To use another phone. Until that one is set up, the site stays closed.
        Livewire::test(TwoStepSignIn::class)->call('turnOff')->assertOk();
        $this->get(route('dashboard'))->assertRedirect(route('account.two-step'));
    }

    public function test_people_agree_to_a_policy_and_again_when_it_changes(): void
    {
        $policy = SitePolicy::factory()->create(['title' => 'House rules', 'body' => 'Be kind <script>alert(1)</script>']);
        $optional = SitePolicy::factory()->create(['title' => 'Photos', 'optional' => true]);
        $user = User::factory()->create();
        $this->actingAs($user);

        $this->get(route('dashboard'))->assertRedirect(route('policies.agree'));
        $this->get(route('policies.agree'))->assertOk()->assertSee('House rules')->assertDontSee('<script>alert(1)', false);

        $page = Livewire::test(AgreePolicies::class);
        $page->call('save')->assertHasErrors('agreed');
        $page->set("agreed.{$policy->id}", true)->call('save')->assertHasNoErrors();
        $this->get(route('dashboard'))->assertOk();
        $this->assertSame(1, $policy->agreements()->count());
        $this->assertSame(0, $optional->agreements()->count());
        $this->assertSame([$user->id, $policy->id], array_values(AuditEvent::where('name', 'policy.agreed')->sole()->only('user_id', 'subject_id')));

        $admin = User::factory()->admin()->create();
        $form = fn () => Livewire::actingAs($admin)->test(PolicyForm::class, ['policy' => $policy->id]);

        $form()->set('body', 'Be very kind')->set('minor', true)->call('save')->assertHasNoErrors();
        $this->actingAs($user)->get(route('dashboard'))->assertOk();

        $form()->set('body', 'Be kind, always')->call('save')->assertHasNoErrors();
        $this->assertSame(2, $policy->fresh()->version);
        $this->actingAs($user)->get(route('dashboard'))->assertRedirect(route('policies.agree'));
    }

    public function test_a_text_that_changes_while_it_is_read_is_shown_again(): void
    {
        $policy = SitePolicy::factory()->create();
        $page = Livewire::actingAs(User::factory()->create())->test(AgreePolicies::class);
        $policy->update(['version' => 2, 'body' => 'Changed']);

        $page->set("agreed.{$policy->id}", true)->call('save')->assertHasErrors('agreed');
        $this->assertSame(0, $policy->agreements()->count());

        $page->set("agreed.{$policy->id}", true)->call('save')->assertHasNoErrors();
        $this->assertSame(2, $policy->agreements()->sole()->version);
    }

    public function test_visitors_read_active_policies_only(): void
    {
        $active = SitePolicy::factory()->create(['title' => 'Cookies', 'audience' => 'everyone']);
        $draft = SitePolicy::factory()->create(['title' => 'Secret draft', 'status' => 'draft']);

        $this->get(route('policies.index'))->assertOk()->assertSee('Cookies')->assertDontSee('Secret draft');
        $this->get(route('policies.show', $active))->assertOk();
        $this->get(route('policies.show', $draft))->assertNotFound();

        Livewire::actingAs(User::factory()->admin()->create())->test(PolicyList::class)->call('activate', $draft->id);
        $this->assertSame('active', $draft->fresh()->status);
    }

    public function test_required_details_are_asked_and_locked_ones_cannot_be_forged(): void
    {
        ProfileField::factory()->create(['shortname' => 'house', 'type' => 'menu', 'options' => ['Red', 'Blue'], 'required' => true]);
        $locked = ProfileField::factory()->create(['shortname' => 'number', 'type' => 'text', 'locked' => true]);
        $user = User::factory()->create();
        $this->actingAs($user)->get(route('dashboard'))->assertRedirect(route('account.details'));
        $this->get(route('account.details'))->assertOk();

        $page = Livewire::test(MoreDetails::class);
        $page->call('save')->assertHasErrors('custom.house');
        $page->set('custom.house', 'Green')->call('save')->assertHasErrors('custom.house');
        $page->set('custom.house', 'Red')->set('custom.number', 'forged')->call('save')->assertHasNoErrors();

        $this->assertSame(0, $locked->values()->count());
        $this->get(route('dashboard'))->assertOk();
    }

    public function test_registration_follows_the_email_domain_and_password_rules(): void
    {
        Settings::set('registration_open', true);
        Settings::set('allowed_email_domains', 'school.test');
        Settings::set('denied_email_domains', '');
        Settings::set('password_min_length', 12);
        $register = fn (string $email, string $password) => $this->post(route('register.store'), [
            'name' => 'Ann', 'email' => $email, 'password' => $password, 'password_confirmation' => $password,
        ]);

        $register('ann@other.test', 'Long-enough-77')->assertSessionHasErrors('email');
        $register('ann@school.test', 'Short-77')->assertSessionHasErrors('password');
        $register('ann@school.test', 'Long-enough-77')->assertSessionHasNoErrors();
        $this->assertTrue(User::where('email', 'ann@school.test')->exists());
    }

    public function test_updates_of_an_open_page_do_not_check_everything_each_time(): void
    {
        $this->actingAs(User::factory()->create())->get(route('dashboard'))->assertOk();
        SitePolicy::factory()->create();

        // A page that asks for news every few seconds.
        $poll = fn () => $this->withHeader('X-Livewire', '1')->get(route('dashboard'));
        $poll()->assertOk();
        $this->travel(61)->seconds();
        $poll()->assertRedirect(route('policies.agree'));

        $this->travelBack();
        $this->withoutHeader('X-Livewire')->get(route('dashboard'))->assertRedirect(route('policies.agree'));
    }

    public function test_visitors_read_only_the_policies_meant_for_everyone(): void
    {
        $open = SitePolicy::factory()->create(['title' => 'Cookies', 'audience' => 'everyone']);
        $inside = SitePolicy::factory()->create(['title' => 'Staff room']);

        $this->get(route('policies.index'))->assertOk()->assertSee('Cookies')->assertDontSee('Staff room');
        $this->get(route('policies.show', $inside))->assertNotFound();
        $this->view('livewire.accounts.register-extras', ['errors' => new ViewErrorBag])
            ->assertSee(route('policies.show', $open))->assertDontSee('Staff room');

        $this->actingAs(User::factory()->create())->get(route('policies.show', $inside))->assertOk();
    }

    public function test_a_policy_can_be_deleted_until_somebody_agrees(): void
    {
        [$used, $unused] = SitePolicy::factory()->count(2)->create()->all();
        $used->agreements()->create(['version' => 1, 'user_id' => User::factory()->create()->id, 'agreed_at' => now()]);
        $list = Livewire::actingAs(User::factory()->admin()->create())->test(PolicyList::class);

        $list->call('delete', $used->id)->assertHasErrors('policy');
        $list->call('delete', $unused->id)->assertHasNoErrors();
        $this->assertSame([$used->id], SitePolicy::pluck('id')->all());
    }

    public function test_registration_can_ask_extra_questions(): void
    {
        Settings::set('registration_open', true);
        ProfileField::factory()->create(['shortname' => 'house', 'name' => 'House', 'type' => 'menu', 'options' => ['Red', 'Blue'], 'on_signup' => true, 'required' => true]);
        ProfileField::factory()->create(['shortname' => 'secret', 'name' => 'Staff note', 'visibility' => 'hidden', 'on_signup' => true]);
        ProfileField::factory()->create(['shortname' => 'later', 'name' => 'Asked later']);

        $this->view('livewire.accounts.register-extras', ['errors' => new ViewErrorBag])
            ->assertSee('custom[house]', false)->assertDontSee('Staff note')->assertDontSee('Asked later');

        $register = function (string $email, array $custom) {
            auth()->logout();

            return $this->post(route('register.store'), [
                'name' => 'Ann', 'email' => $email, 'password' => 'Long-enough-77', 'password_confirmation' => 'Long-enough-77', 'custom' => $custom,
            ]);
        };

        $register('ann@school.test', ['house' => 'Green'])->assertSessionHasErrors('custom.house');
        $register('ann@school.test', ['house' => 'Red', 'secret' => 'forged', 'later' => 'forged'])->assertSessionHasNoErrors();
        $this->assertSame(['house' => 'Red'], CustomFields::answers(User::where('email', 'ann@school.test')->sole()));

        // Left out, for example by an older copy of the page: asked for after signing in instead of refusing the account.
        $register('bob@school.test', [])->assertSessionHasNoErrors();
        $this->assertTrue(CustomFields::missingFor(User::where('email', 'bob@school.test')->sole()));
    }
}
