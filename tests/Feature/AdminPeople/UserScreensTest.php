<?php

namespace Tests\Feature\AdminPeople;

use App\Accounts\TwoStep;
use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Livewire\Admin\People\Administrators;
use App\Livewire\Admin\People\CohortList;
use App\Livewire\Admin\People\CohortMembers;
use App\Livewire\Admin\People\ProfileFields;
use App\Livewire\Admin\UserCreate;
use App\Livewire\Admin\UserEdit;
use App\Livewire\Admin\UserList;
use App\Models\AuditEvent;
use App\Models\Cohort;
use App\Models\Course;
use App\Models\ProfileField;
use App\Models\SitePolicy;
use App\Models\User;
use App\Notifications\Accounts\SiteMessage;
use App\Notifications\People\Invitation;
use App\Notifications\Profile\ResetPassword;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Livewire\Livewire;
use Tests\TestCase;

class UserScreensTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_screen_opens_for_the_right_people_only(): void
    {
        $cohort = Cohort::factory()->create();
        $policy = SitePolicy::factory()->create(['status' => 'draft']);
        $person = User::factory()->create();
        $both = [
            route('admin.users.index'), route('admin.users.create'), route('admin.users.upload'), route('admin.cohorts'),
            route('admin.cohorts.members', $cohort), route('admin.roles'), route('admin.users.edit', $person),
        ];
        $adminOnly = [
            route('admin.profile-fields'), route('admin.administrators'), route('admin.policies'), route('admin.policies.create'),
            route('admin.policies.edit', $policy), route('admin.policies.agreements', $policy),
            route('admin.policies.agreements', [$policy, 'show' => 'missing']), route('admin.data-requests'),
        ];
        $teacher = User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create();

        $this->actingAs(User::factory()->admin()->create());
        foreach ([...$both, ...$adminOnly] as $url) {
            $this->get($url)->assertOk();
        }

        $this->actingAs(User::factory()->manager()->create());
        foreach ($both as $url) {
            $this->get($url)->assertOk();
        }
        foreach ($adminOnly as $url) {
            $this->get($url)->assertForbidden();
        }

        $this->actingAs($teacher);
        foreach ([...$both, ...$adminOnly] as $url) {
            $this->get($url)->assertForbidden();
        }
    }

    public function test_the_users_tab_lists_the_screens_a_person_may_open(): void
    {
        $this->actingAs(User::factory()->admin()->create())->get(route('admin.index', ['tab' => 'users']))
            ->assertOk()->assertSee(route('admin.users.upload'))->assertSee(route('admin.data-requests'));

        $this->actingAs(User::factory()->manager()->create())->get(route('admin.index', ['tab' => 'users']))
            ->assertOk()->assertSee(route('admin.cohorts'))->assertDontSee(route('admin.data-requests'));
    }

    public function test_everyone_finds_two_step_sign_in_and_their_data_in_their_own_menu(): void
    {
        $this->actingAs(User::factory()->create())->get(route('dashboard'))
            ->assertOk()->assertSee(route('account.two-step'))->assertSee(route('account.data'));
    }

    public function test_the_list_filters_and_sorts(): void
    {
        $cohort = Cohort::factory()->create();
        $ann = User::factory()->create(['name' => 'Ann Early', 'last_access_at' => now()->subDays(100)]);
        $bob = User::factory()->create(['name' => 'Bob Recent', 'last_access_at' => now()->subDay()]);
        $cat = User::factory()->unverified()->create(['name' => 'Cat Never', 'last_access_at' => null]);
        $cohort->members()->attach($bob);

        // Opening the page counts as the admin's own last access.
        $list = Livewire::actingAs(User::factory()->admin()->create(['name' => 'Zed Admin', 'last_access_at' => now()]))->test(UserList::class);

        $names = fn () => $list->viewData('users')->pluck('name')->all();
        $list->call('sortBy', 'last_access_at');
        $this->assertSame(['Ann Early', 'Bob Recent', 'Zed Admin', 'Cat Never'], $names());
        $list->call('sortBy', 'last_access_at');
        $this->assertSame(['Zed Admin', 'Bob Recent', 'Ann Early', 'Cat Never'], $names());

        $list->set('away', '90');
        $this->assertSame([$ann->name], $names());
        $list->set('away', 'never');
        $this->assertSame([$cat->name], $names());
        $list->call('clearFilters')->set('cohort', (string) $cohort->id);
        $this->assertSame([$bob->name], $names());
        $list->call('clearFilters')->set('status', 'invited');
        $this->assertSame([$cat->name], $names());

        // A made-up column falls back to the name instead of reaching the database.
        $list->call('clearFilters')->set('sort', 'password')->assertOk();
    }

    public function test_an_admin_changes_many_people_at_once_but_never_themself(): void
    {
        Notification::fake();
        $admin = User::factory()->admin()->create();
        $people = User::factory()->count(2)->create();
        $cohort = Cohort::factory()->create();
        $ids = $people->push($admin)->pluck('id')->map(strval(...))->all();
        $list = Livewire::actingAs($admin)->test(UserList::class);

        $list->call('suspendSelected')->assertHasErrors('selected');

        $list->set('selected', $ids)->call('suspendSelected')->assertHasNoErrors()->assertSet('selected', []);
        $this->assertSame(2, User::whereNotNull('suspended_at')->count());
        $this->assertNull($admin->fresh()->suspended_at);

        $list->set('selected', $ids)->call('reinstateSelected');
        $this->assertSame(0, User::whereNotNull('suspended_at')->count());

        $list->set('selected', $ids)->call('forcePasswordChange');
        $this->assertSame(2, User::where('must_change_password', true)->count());

        $list->set('selected', $ids)->set('toCohort', (string) $cohort->id)->call('addToCohort');
        $this->assertSame(3, $cohort->members()->count());

        $list->set('selected', [$ids[0]])->set('subject', 'Hello')->set('text', 'Welcome')->call('sendMessage')->assertHasNoErrors();
        Notification::assertSentTo($people[0], SiteMessage::class);
        Notification::assertNotSentTo($people[1], SiteMessage::class);

        $list->set('selected', [$ids[0]])->call('download')->assertFileDownloaded();

        $list->set('selected', $ids)->call('eraseSelected');
        $this->assertSame(2, User::whereNotNull('erased_at')->count());
        $this->assertSame(1, $cohort->members()->count());
        $this->assertTrue(AuditEvent::where('name', 'users.erased')->exists());
    }

    public function test_a_manager_cannot_change_accounts_from_the_list(): void
    {
        $person = User::factory()->create();
        $this->actingAs(User::factory()->manager()->create());

        foreach (['suspendSelected', 'reinstateSelected', 'forcePasswordChange', 'eraseSelected'] as $action) {
            Livewire::test(UserList::class)->set('selected', [(string) $person->id])->call($action)->assertForbidden();
        }
        foreach (['suspend', 'reinstate', 'sendPasswordLink', 'askErase'] as $action) {
            Livewire::test(UserList::class)->call($action, $person->id)->assertForbidden();
        }

        $this->assertNull($person->fresh()->suspended_at);
    }

    public function test_a_password_link_goes_out_and_nobody_sees_a_password(): void
    {
        Notification::fake();
        $member = User::factory()->create();
        $invited = User::factory()->unverified()->create();
        $list = Livewire::actingAs(User::factory()->admin()->create())->test(UserList::class);

        $list->call('sendPasswordLink', $member->id)->call('sendPasswordLink', $invited->id);

        Notification::assertSentTo($member, ResetPassword::class);
        Notification::assertSentTo($invited, Invitation::class);
    }

    public function test_adding_a_user_sends_an_invitation_with_cohort_and_custom_fields(): void
    {
        Notification::fake();
        Settings::set('allowed_email_domains', 'school.test');
        $cohort = Cohort::factory()->create();
        ProfileField::factory()->create(['shortname' => 'house', 'type' => 'text']);

        $form = Livewire::actingAs(User::factory()->admin()->create())->test(UserCreate::class)
            ->set('name', 'New Person')->set('email', 'new@other.test')->call('save')->assertHasErrors('email');
        $form->set('email', 'New@School.test')->set('timezone', 'Europe/London')->set('cohort', (string) $cohort->id)
            ->set('custom.house', 'Red')->call('save')->assertHasNoErrors()->assertRedirect(route('admin.users.index'));

        $person = User::where('email', 'new@school.test')->sole();
        $this->assertSame('Europe/London', $person->timezone);
        $this->assertTrue($person->cohorts->contains($cohort));
        $this->assertSame('Red', $person->profileValues()->sole()->value);
        Notification::assertSentTo($person, Invitation::class);
    }

    public function test_an_admin_helps_someone_who_cannot_sign_in(): void
    {
        $person = User::factory()->create();
        $person->forceFill(['two_factor_secret' => encrypt('x'), 'two_factor_recovery_codes' => encrypt('[]'), 'two_factor_confirmed_at' => now()])->save();
        $edit = Livewire::actingAs(User::factory()->admin()->create())->test(UserEdit::class, ['user' => $person]);

        $edit->call('forcePasswordChange')->call('resetTwoStep')->assertOk();

        $person->refresh();
        $this->assertTrue($person->must_change_password);
        $this->assertFalse($person->hasEnabledTwoFactorAuthentication());
        $this->assertTrue(AuditEvent::where('name', 'user.two_factor_reset')->exists());

        $this->actingAs(User::factory()->manager()->create());
        Livewire::test(UserEdit::class, ['user' => $person])->call('resetTwoStep')->assertForbidden();
    }

    public function test_cohorts_are_made_filled_and_deleted(): void
    {
        $manager = User::factory()->manager()->create();
        $person = User::factory()->create(['name' => 'Ann Example']);
        $list = Livewire::actingAs($manager)->test(CohortList::class);

        $list->call('open')->set('name', 'Year 10')->set('code', 'Y10')->call('save')->assertHasNoErrors();
        $cohort = Cohort::sole();
        $list->call('open')->set('name', 'Copy')->set('code', 'Y10')->call('save')->assertHasErrors('code');

        $members = Livewire::test(CohortMembers::class, ['cohort' => $cohort])->set('searchOut', 'Ann')->assertSee('Ann Example');
        $members->set('adding', [(string) $person->id])->call('add');
        $this->assertTrue($cohort->members()->whereKey($person->id)->exists());

        // Nothing ticked must not empty the cohort.
        $members->set('removing', [])->call('remove');
        $this->assertSame(1, $cohort->members()->count());
        $members->set('removing', [(string) $person->id])->call('remove');
        $this->assertSame(0, $cohort->members()->count());

        $list->call('delete', $cohort->id);
        $this->assertSame(0, Cohort::count());
        $this->assertNotNull($person->fresh());
    }

    public function test_profile_fields_are_made_ordered_and_deleted(): void
    {
        $page = Livewire::actingAs(User::factory()->admin()->create())->test(ProfileFields::class);

        $page->call('open')->set('name', 'House')->set('shortname', 'My House')->call('save')->assertHasErrors('shortname');
        $page->set('shortname', 'house')->set('type', 'menu')->call('save')->assertHasErrors('options');
        $page->set('options', "Red\n\n Blue \nRed")->call('save')->assertHasNoErrors();
        $page->call('open')->set('name', 'Number')->set('shortname', 'number')->call('save')->assertHasNoErrors();

        [$house, $number] = ProfileField::orderBy('position')->get()->all();
        $this->assertSame(['Red', 'Blue'], $house->options);

        $page->call('moveUp', $number->id);
        $this->assertSame(['number', 'house'], ProfileField::orderBy('position')->pluck('shortname')->all());

        // The type is fixed once people may have answered.
        $page->call('open', $house->id)->set('type', 'date')->call('save')->assertHasNoErrors();
        $this->assertSame('menu', $house->fresh()->type);

        $page->call('delete', $house->id);
        $this->assertSame(1, ProfileField::count());
    }

    public function test_site_roles_are_given_and_taken_away(): void
    {
        $admin = User::factory()->admin()->create();
        $person = User::factory()->create();
        $page = Livewire::actingAs($admin)->test(Administrators::class);

        $page->set('email', 'nobody@example.com')->call('add')->assertHasErrors('email');
        $page->set('email', $person->email)->set('role', 'manager')->call('add')->assertHasNoErrors();
        $this->assertSame(SiteRole::Manager, $person->fresh()->site_role);

        $page->call('remove', $person->id);
        $this->assertSame(SiteRole::Member, $person->fresh()->site_role);
        $page->call('remove', $admin->id)->assertForbidden();
    }

    public function test_two_step_policies_name_who_they_cover(): void
    {
        $teacher = User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create();
        $student = User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Student)->create();
        $admin = User::factory()->admin()->create();
        $covered = fn () => array_map(TwoStep::requiredFor(...), [$admin, $teacher, $student]);

        $this->assertSame([false, false, false], $covered());

        foreach (array_keys(TwoStep::POLICIES) as $policy) {
            Settings::set('two_factor_policy', $policy);
            $results[$policy] = $covered();
        }

        $this->assertSame([true, true, false], $results['staff']);
    }

    public function test_deleting_one_person_from_their_row_keeps_the_ticks(): void
    {
        $people = User::factory()->count(3)->create();
        $ticked = [(string) $people[0]->id, (string) $people[1]->id];
        $list = Livewire::actingAs(User::factory()->admin()->create())->test(UserList::class)->set('selected', $ticked);

        $list->call('askErase', $people[2]->id)->assertSet('selected', $ticked)->assertSee('Delete '.$people[2]->name.'?')
            ->call('erasePerson')->assertSet('selected', $ticked);

        $this->assertSame([$people[2]->id], User::whereNotNull('erased_at')->pluck('id')->all());
        $list->call('erasePerson')->assertNotFound();
    }

    public function test_a_changed_address_follows_the_email_domain_rule(): void
    {
        Notification::fake();
        Settings::set('allowed_email_domains', 'school.test');
        $person = User::factory()->create(['email' => 'old@elsewhere.test']);
        $edit = Livewire::actingAs(User::factory()->admin()->create())->test(UserEdit::class, ['user' => $person]);

        // An address from before the rule may stay.
        $edit->set('name', 'New Name')->call('save')->assertHasNoErrors();
        $edit->set('email', 'new@elsewhere.test')->call('save')->assertHasErrors('email');
        $edit->set('email', 'new@school.test')->call('save')->assertHasNoErrors();
        $this->assertSame('new@school.test', $person->fresh()->email);
    }

    public function test_an_admin_can_give_a_new_user_a_first_password(): void
    {
        Notification::fake();
        $form = Livewire::actingAs(User::factory()->admin()->create())->test(UserCreate::class)
            ->set('name', 'New Person')->set('email', 'new@school.test')->set('invite', false)
            ->call('save')->assertHasErrors('password');
        $form->set('password', 'First-one-77')->call('save')->assertHasNoErrors()->assertRedirect(route('admin.users.index'));

        $person = User::where('email', 'new@school.test')->sole();
        $this->assertTrue(Hash::check('First-one-77', $person->password));
        $this->assertTrue($person->must_change_password);
        $this->assertTrue($person->hasVerifiedEmail());
        Notification::assertNothingSent();
        $this->assertStringNotContainsString('First-one-77', AuditEvent::all()->toJson());

        // A manager can only invite, because a password would let them sign in as that person.
        Livewire::actingAs(User::factory()->manager()->create())->test(UserCreate::class)->assertDontSee('Send an invitation')
            ->set('name', 'Other')->set('email', 'other@school.test')->set('invite', false)->set('password', 'First-one-77')
            ->call('save')->assertForbidden();
        $this->assertFalse(User::where('email', 'other@school.test')->exists());
    }

    public function test_the_list_filters_by_site_role(): void
    {
        $admin = User::factory()->admin()->create();
        $manager = User::factory()->manager()->create();
        $member = User::factory()->create();
        $list = Livewire::actingAs($admin)->test(UserList::class);

        foreach (['admin' => $admin, 'manager' => $manager, 'member' => $member] as $role => $person) {
            $this->assertSame([$person->id], $list->set('role', $role)->viewData('users')->pluck('id')->all());
        }

        $list->set('role', 'made-up')->assertOk();
    }

    public function test_a_field_can_have_a_default_and_ask_for_different_answers(): void
    {
        $page = Livewire::actingAs(User::factory()->admin()->create())->test(ProfileFields::class);
        $page->call('open')->set('name', 'House')->set('shortname', 'house')->set('type', 'menu')->set('options', "Red\nBlue")
            ->set('defaultValue', 'Green')->call('save')->assertHasErrors('defaultValue');
        $page->set('defaultValue', 'Blue')->set('uniqueValues', true)->call('save')->assertHasNoErrors();
        $page->call('open')->set('name', 'Number')->set('shortname', 'number')->set('uniqueValues', true)->call('save')->assertHasNoErrors();
        $house = ProfileField::where('shortname', 'house')->sole();
        $this->assertSame('Blue', $house->default_value);
        $this->assertFalse($house->unique_values); // a menu has too few answers for that

        [$ann, $bob] = User::factory()->count(2)->create()->all();
        $edit = fn (User $person) => Livewire::test(UserEdit::class, ['user' => $person]);

        $edit($ann)->assertSet('custom.house', 'Blue')->set('custom.number', 'A1')->call('saveFields')->assertHasNoErrors()
            ->call('saveFields')->assertHasNoErrors();
        $edit($bob)->set('custom.number', ' A1 ')->call('saveFields')->assertHasErrors('custom.number')
            ->set('custom.number', 'A2')->call('saveFields')->assertHasNoErrors();
    }
}
