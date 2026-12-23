<?php

namespace Tests\Feature\PeopleForum;

use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Livewire\Admin\UserCreate;
use App\Livewire\Admin\UserEdit;
use App\Livewire\Admin\UserList;
use App\Livewire\Settings\Profile;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Post;
use App\Models\User;
use App\Notifications\People\Invitation;
use App\People\Accounts;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PeopleTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{string}> */
    public static function outsiders(): array
    {
        return ['teacher' => ['teacher'], 'assistant' => ['assistant'], 'student' => ['student'], 'no course' => ['none']];
    }

    private function person(string $who): User
    {
        return match ($who) {
            'admin' => User::factory()->admin()->create(),
            'manager' => User::factory()->manager()->create(),
            'none' => User::factory()->create(),
            default => User::factory()->enrolledIn(Course::factory()->create(), CourseRole::from($who))->create(),
        };
    }

    #[DataProvider('outsiders')]
    public function test_people_without_a_site_role_cannot_open_or_drive_the_people_screens(string $who): void
    {
        $me = $this->person($who);
        $other = User::factory()->create();
        $this->actingAs($me);

        foreach ([route('admin.users.index'), route('admin.users.create'), route('admin.users.edit', $other), route('admin.users.edit', $me)] as $url) {
            $this->get($url)->assertForbidden();
        }

        Livewire::test(UserList::class)->assertForbidden();
        Livewire::test(UserCreate::class)->assertForbidden();
        Livewire::test(UserEdit::class, ['user' => $other])->assertForbidden();
    }

    public function test_visitors_are_sent_to_sign_in(): void
    {
        $this->get(route('admin.users.index'))->assertRedirect(route('login'));
        $this->get(route('admin.users.edit', User::factory()->create()))->assertRedirect(route('login'));
    }

    public function test_someone_who_loses_their_site_role_loses_the_open_screen_too(): void
    {
        $admin = $this->person('admin');
        $target = User::factory()->create();
        $screen = Livewire::actingAs($admin)->test(UserEdit::class, ['user' => $target]);

        $admin->forceFill(['site_role' => SiteRole::Member])->save();

        $screen->call('suspend')->assertForbidden();
        $this->assertNull($target->fresh()->suspended_at);
    }

    public function test_list_searches_and_filters(): void
    {
        $admin = User::factory()->admin()->create(['name' => 'Ada Admin']);
        User::factory()->create(['name' => 'Bea Active', 'email' => 'bea@example.com']);
        User::factory()->suspended()->create(['name' => 'Cal Suspended']);
        User::factory()->unverified()->create(['name' => 'Dee Invited']);
        User::factory()->create(['name' => 'Former user #9', 'erased_at' => now(), 'suspended_at' => now()]);

        $this->actingAs($admin)->get(route('admin.users.index'))->assertOk()->assertSee('Bea Active');

        Livewire::actingAs($admin)->test(UserList::class)
            ->assertSee(['Ada Admin', 'Bea Active', 'Cal Suspended', 'Dee Invited'])
            ->assertDontSee('Former user')
            ->set('search', 'BEA@')->assertSee('Bea Active')->assertDontSee('Cal Suspended')
            ->set('search', '')
            ->set('status', 'suspended')->assertSee('Cal Suspended')->assertDontSee('Bea Active')
            ->set('status', 'invited')->assertSee('Dee Invited')->assertDontSee('Cal Suspended')
            ->set('status', '')->set('role', 'admin')->assertSee('Ada Admin')->assertDontSee('Bea Active')->set('role', '')
            ->set('status', 'active')->assertSee('Bea Active')->assertDontSee(['Cal Suspended', 'Dee Invited'])
            ->set('search', 'nobody-here')->assertSee('No one matches');
    }

    public function test_list_does_not_run_more_queries_for_more_people(): void
    {
        $this->actingAs($this->person('admin'));
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::test(UserList::class);

            return count(DB::getQueryLog());
        };

        $count(); // the visit it notes makes the next page show a time, which reads this person's time format once
        $few = $count();
        User::factory()->count(20)->create();

        $this->assertLessThanOrEqual($few, $count());
    }

    public function test_admin_invites_someone_by_email(): void
    {
        Notification::fake();
        $admin = $this->person('admin');

        Livewire::actingAs($admin)->test(UserCreate::class)
            ->set('name', 'New Person')->set('email', ' New@Example.COM ')->set('role', 'manager')
            ->call('save')->assertHasNoErrors()->assertRedirect(route('admin.users.index'));

        $user = User::where('email', 'new@example.com')->sole();
        $this->assertSame(SiteRole::Manager, $user->site_role);
        $this->assertFalse($user->hasVerifiedEmail());
        Notification::assertSentToTimes($user, Invitation::class, 1);
        $this->assertDatabaseHas('audit_events', ['name' => 'user.created', 'user_id' => $admin->id, 'subject_id' => $user->id]);
    }

    public function test_an_email_can_be_used_once_whatever_its_case(): void
    {
        Notification::fake();
        User::factory()->create(['email' => 'taken@example.com']);

        Livewire::actingAs($this->person('admin'))->test(UserCreate::class)
            ->set('name', 'Copy')->set('email', 'TAKEN@example.com')
            ->call('save')->assertHasErrors('email');

        $this->assertSame(1, User::where('email', 'taken@example.com')->count());
        Notification::assertNothingSent();
    }

    public function test_a_name_and_a_real_email_are_needed(): void
    {
        Livewire::actingAs($this->person('admin'))->test(UserCreate::class)
            ->set('email', 'not-an-email')->set('role', 'owner')
            ->call('save')->assertHasErrors(['name', 'email', 'role']);
    }

    public function test_a_manager_can_invite_members_only(): void
    {
        Notification::fake();
        $manager = $this->person('manager');

        foreach (['admin', 'manager'] as $role) {
            Livewire::actingAs($manager)->test(UserCreate::class)
                ->set('name', 'X')->set('email', "$role@example.com")->set('role', $role)
                ->call('save')->assertForbidden();
            $this->assertDatabaseMissing('users', ['email' => "$role@example.com"]);
        }

        Livewire::actingAs($manager)->test(UserCreate::class)
            ->set('name', 'X')->set('email', 'member@example.com')->call('save')->assertHasNoErrors();
        $this->assertDatabaseHas('users', ['email' => 'member@example.com', 'site_role' => 'member']);
    }

    public function test_the_invitation_email_carries_a_working_link(): void
    {
        $user = User::factory()->unverified()->create(['email_notifications' => false]);

        $mail = (new Invitation)->toMail($user);

        $this->assertSame(['mail'], (new Invitation)->via($user));
        $this->get($mail->actionUrl)->assertOk()->assertSee($user->email);
    }

    public function test_an_invitation_sets_the_password_and_works_once(): void
    {
        $user = User::factory()->unverified()->create();
        $url = Accounts::invitationUrl($user);
        $password = Str::password(20);

        $this->post($url, ['password' => $password, 'password_confirmation' => 'different'])->assertSessionHasErrors('password');
        $this->assertFalse($user->fresh()->hasVerifiedEmail());

        $this->post($url, ['password' => $password, 'password_confirmation' => $password])->assertRedirect(route('login'));
        $this->assertTrue($user->fresh()->hasVerifiedEmail());
        $this->assertTrue(Hash::check($password, $user->fresh()->password));
        $this->assertGuest();

        $second = Str::password(20);
        $this->get($url)->assertForbidden()->assertSee('no longer works');
        $this->post($url, ['password' => $second, 'password_confirmation' => $second])->assertForbidden();
        $this->assertTrue(Hash::check($password, $user->fresh()->password));
    }

    public function test_an_invitation_ends_after_seven_days(): void
    {
        $url = Accounts::invitationUrl(User::factory()->unverified()->create());

        $this->travel(6)->days();
        $this->get($url)->assertOk();
        $this->travel(25)->hours();
        $this->get($url)->assertForbidden();
    }

    public function test_a_changed_link_does_not_open_another_account(): void
    {
        $mine = User::factory()->unverified()->create();
        $other = User::factory()->unverified()->create();
        $url = str_replace("/invitations/{$mine->id}/", "/invitations/{$other->id}/", Accounts::invitationUrl($mine));

        $this->get($url)->assertForbidden()->assertDontSee($other->email);
    }

    public function test_sending_a_new_invitation_stops_the_old_link(): void
    {
        Notification::fake();
        $user = User::factory()->unverified()->create();
        $old = Accounts::invitationUrl($user);

        Livewire::actingAs($this->person('admin'))->test(UserEdit::class, ['user' => $user])->call('resendInvitation')->assertOk();
        auth()->logout();

        Notification::assertSentTo($user, Invitation::class);
        $this->get($old)->assertForbidden();
        $this->get(Accounts::invitationUrl($user->fresh()))->assertOk();
    }

    public function test_no_invitation_for_people_who_already_joined_or_are_suspended(): void
    {
        Notification::fake();
        $admin = $this->person('admin');
        $suspended = User::factory()->unverified()->suspended()->create();

        foreach ([User::factory()->create(), $suspended] as $user) {
            $before = $user->password;
            Livewire::actingAs($admin)->test(UserEdit::class, ['user' => $user])->call('resendInvitation')->assertForbidden();
            $this->assertSame($before, $user->fresh()->password);
        }

        auth()->logout();
        $this->get(Accounts::invitationUrl($suspended))->assertForbidden();
        Notification::assertNothingSent();
    }

    public function test_admin_edits_details_and_a_new_email_must_be_confirmed(): void
    {
        Notification::fake();
        $user = User::factory()->create();

        Livewire::actingAs($this->person('admin'))->test(UserEdit::class, ['user' => $user])
            ->set('name', 'Renamed')->call('save')->assertHasNoErrors();
        $this->assertSame('Renamed', $user->fresh()->name);
        $this->assertTrue($user->fresh()->hasVerifiedEmail());

        Livewire::test(UserEdit::class, ['user' => $user->fresh()])
            ->set('email', 'Moved@example.com')->call('save')->assertHasNoErrors();
        $this->assertSame('moved@example.com', $user->fresh()->email);
        $this->assertFalse($user->fresh()->hasVerifiedEmail());
        Notification::assertSentTo($user, VerifyEmail::class);
        Notification::assertNotSentTo($user, Invitation::class);
    }

    public function test_correcting_the_email_of_an_invited_person_sends_the_invitation_there(): void
    {
        Notification::fake();
        $user = User::factory()->unverified()->create();
        $old = Accounts::invitationUrl($user);

        Livewire::actingAs($this->person('admin'))->test(UserEdit::class, ['user' => $user])
            ->set('email', 'right@example.com')->call('save')->assertHasNoErrors();
        auth()->logout();

        Notification::assertSentTo($user, Invitation::class);
        $this->get($old)->assertForbidden();
    }

    public function test_a_manager_can_look_but_not_change_anyone(): void
    {
        $manager = $this->person('manager');
        $target = User::factory()->create(['name' => 'Target']);

        $this->actingAs($manager)->get(route('admin.users.edit', $target))->assertOk()
            ->assertSee('Target')->assertDontSee(['Save details', 'Suspend account', 'Erase account', 'Change role']);

        $actions = [
            'save' => ['name' => 'Hacked'],
            'changeRole' => ['role' => 'admin'],
            'suspend' => [], 'reinstate' => [], 'erase' => [], 'resendInvitation' => [],
        ];

        foreach ($actions as $action => $input) {
            Livewire::test(UserEdit::class, ['user' => $target])->set($input)->call($action)->assertForbidden();
        }

        $target->refresh();
        $this->assertSame('Target', $target->name);
        $this->assertSame(SiteRole::Member, $target->site_role);
        $this->assertNull($target->suspended_at);
        $this->assertNull($target->erased_at);
    }

    public function test_an_admin_cannot_demote_suspend_or_erase_themselves(): void
    {
        $admin = $this->person('admin');
        $this->person('admin');

        foreach (['changeRole', 'suspend', 'erase'] as $action) {
            Livewire::actingAs($admin)->test(UserEdit::class, ['user' => $admin])
                ->set('role', 'member')->call($action)->assertForbidden();
        }

        $admin->refresh();
        $this->assertTrue($admin->isAdmin());
        $this->assertNull($admin->suspended_at);
        $this->assertNull($admin->erased_at);
    }

    public function test_the_last_active_admin_stays_even_if_the_policy_was_passed(): void
    {
        $last = $this->person('admin');
        User::factory()->admin()->suspended()->create();

        foreach ([
            fn () => Accounts::changeRole($last, SiteRole::Member),
            fn () => Accounts::suspend($last),
            fn () => Accounts::erase($last),
        ] as $action) {
            $refused = false;

            try {
                $action();
            } catch (ValidationException) {
                $refused = true;
            }

            $last->refresh();
            $this->assertTrue($refused && $last->isAdmin() && ! $last->suspended_at && ! $last->erased_at);
        }
    }

    /** Changing the address un-confirms it for everyone (ACC-6), so the profile must stay reachable to put it right. */
    public function test_the_only_admin_can_undo_a_mistyped_email_without_help(): void
    {
        Notification::fake();
        $admin = User::factory()->admin()->create(['email' => 'right@example.com']);

        Livewire::actingAs($admin)->test(Profile::class)
            ->set('email', 'wrong@example.com')->set('current_password', 'password')->call('updateProfileInformation')->assertHasNoErrors();
        $admin->refresh(); // the signed-in person, as the next request would load them

        $this->get(route('admin.users.index'))->assertRedirect(route('verification.notice'));
        $this->get(route('verification.notice'))->assertOk()->assertSee(route('profile.edit'));

        $page = $this->get(route('profile.edit'))->assertOk()->getContent();
        preg_match('/wire:snapshot="([^"]*settings\.profile[^"]*)"/', $page, $snapshot);
        $this->withHeader('X-Livewire', '1')->postJson(app('livewire')->getUpdateUri(), ['components' => [[
            'snapshot' => html_entity_decode($snapshot[1], ENT_QUOTES),
            'updates' => ['email' => 'right@example.com', 'current_password' => 'password'],
            'calls' => [['method' => 'updateProfileInformation', 'params' => [], 'metadata' => []]],
        ]]])->assertOk();
        $this->assertSame('right@example.com', $admin->refresh()->email);

        $link = Notification::sent($admin, VerifyEmail::class)->last()->toMail($admin)->actionUrl;
        $this->get($link)->assertRedirect();
        $admin->refresh();
        $this->get(route('admin.users.index'))->assertOk();
    }

    public function test_admin_changes_a_role_and_it_is_recorded(): void
    {
        $user = User::factory()->create();

        Livewire::actingAs($this->person('admin'))->test(UserEdit::class, ['user' => $user])
            ->set('role', 'nonsense')->call('changeRole')->assertHasErrors('role')
            ->set('role', 'manager')->call('changeRole')->assertHasNoErrors();

        $this->assertSame(SiteRole::Manager, $user->fresh()->site_role);
        $this->assertSame(['old' => 'member', 'new' => 'manager'], AuditEvent::where('name', 'user.role_changed')->sole()->data);
    }

    public function test_suspending_ends_access_and_can_be_undone(): void
    {
        $admin = $this->person('admin');
        $user = User::factory()->create();
        DB::table('sessions')->insert(['id' => 'abc', 'user_id' => $user->id, 'payload' => '', 'last_activity' => time()]);

        Livewire::actingAs($admin)->test(UserEdit::class, ['user' => $user])->call('suspend')->assertOk();

        $this->assertNotNull($user->fresh()->suspended_at);
        $this->assertDatabaseMissing('sessions', ['user_id' => $user->id]);
        $this->actingAs($user->fresh())->get(route('dashboard'))->assertRedirect(route('login'));
        $this->assertGuest();

        Livewire::actingAs($admin)->test(UserEdit::class, ['user' => $user->fresh()])->call('reinstate')->assertOk();
        $this->assertNull($user->fresh()->suspended_at);
        $this->assertSame(['user.suspended', 'user.reinstated'], AuditEvent::orderBy('id')->pluck('name')->all());
    }

    public function test_erasing_removes_the_person_and_keeps_their_work(): void
    {
        $user = User::factory()->enrolledIn(Course::factory()->create())
            ->create(['name' => 'Real Name', 'email' => 'real@example.com', 'timezone' => 'Asia/Tokyo']);
        $discussion = Discussion::factory()->for($user)->create();
        $post = Post::factory()->for($discussion)->for($user)->create();
        DB::table('sessions')->insert(['id' => 'abc', 'user_id' => $user->id, 'payload' => '', 'last_activity' => time()]);
        DB::table('password_reset_tokens')->insert(['email' => 'real@example.com', 'token' => 'x', 'created_at' => now()]);
        $user->notifications()->create(['id' => Str::uuid(), 'type' => 'test', 'data' => []]);
        $oldPassword = $user->password;

        Livewire::actingAs($this->person('admin'))->test(UserEdit::class, ['user' => $user])
            ->call('erase')->assertRedirect(route('admin.users.index'));

        $user = $user->fresh();
        $this->assertSame("Former user #{$user->id}", $user->name);
        $this->assertSame("erased-{$user->id}@example.invalid", $user->email);
        $this->assertNotNull($user->erased_at);
        $this->assertNotNull($user->suspended_at);
        $this->assertNull($user->timezone);
        $this->assertNull($user->remember_token);
        $this->assertNotSame($oldPassword, $user->password);
        $this->assertDatabaseMissing('sessions', ['user_id' => $user->id]);
        $this->assertDatabaseMissing('password_reset_tokens', ['email' => 'real@example.com']);
        $this->assertSame(0, $user->notifications()->count());
        $this->assertNotNull($user->enrolments()->sole()->ended_at);
        $this->assertModelExists($post);
        $this->assertStringNotContainsString('real@example.com', AuditEvent::all()->toJson());
    }

    public function test_an_erased_account_cannot_be_changed_or_brought_back(): void
    {
        $user = User::factory()->create(['erased_at' => now(), 'suspended_at' => now()]);
        $this->actingAs($this->person('admin'));

        foreach (['save', 'changeRole', 'suspend', 'reinstate', 'erase', 'resendInvitation'] as $action) {
            Livewire::test(UserEdit::class, ['user' => $user])->call($action)->assertNotFound();
        }

        $this->assertNotNull($user->fresh()->suspended_at);
    }

    public function test_the_account_being_edited_cannot_be_swapped_from_the_browser(): void
    {
        $this->expectException(CannotUpdateLockedPropertyException::class);

        Livewire::actingAs($this->person('admin'))
            ->test(UserEdit::class, ['user' => User::factory()->create()])
            ->set('user', 1);
    }
}
