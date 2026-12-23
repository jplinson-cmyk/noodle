<?php

namespace Tests\Feature\Personal;

use App\Badges\Badges;
use App\Enums\CourseRole;
use App\Livewire\Calendar\CalendarSettings;
use App\Livewire\Calendar\MonthCalendar;
use App\Livewire\Profile\Sessions;
use App\Livewire\Settings\CalendarPreferences;
use App\Models\Activity;
use App\Models\Badge;
use App\Models\CalendarEvent;
use App\Models\Course;
use App\Models\User;
use App\Personal\DashboardLayout;
use App\Support\Preferences;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use Tests\TestCase;

/** Every page opens for each kind of person, visits are noted, and small settings are kept. */
class PersonalPagesTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_personal_page_opens(): void
    {
        $course = Course::factory()->create();
        $student = User::factory()->enrolledIn($course)->create();
        $teacher = User::factory()->enrolledIn($course, CourseRole::Teacher)->create();
        Activity::factory()->for($course)->assignment()->create(['due_at' => now()->addDay()]);
        CalendarEvent::factory()->create(['user_id' => $student->id, 'starts_at' => now()->addDay()]);
        DashboardLayout::add($student, 'text');
        DashboardLayout::add($student, 'badges');
        DashboardLayout::add($student, 'files');

        $pages = [
            route('dashboard'), route('my.courses'), route('preferences'), route('preferences.calendar'), route('user.sessions'), route('user.files'),
            route('user.show'), route('user.show', $teacher), route('user.show', ['user' => $teacher->id, 'course' => $course->id]), route('profile.edit'),
            route('calendar'), route('calendar', ['view' => 'day']), route('calendar', ['view' => 'upcoming']), route('calendar.export'), route('calendar.subscriptions'),
            route('badges.mine'), route('badges.course', $course), route('user.reports'), route('user.posts', $teacher),
        ];

        foreach ([$student, $teacher, User::factory()->admin()->create()] as $user) {
            foreach ([false, true] as $editing) {
                foreach ($pages as $page) {
                    $this->actingAs($user)->withSession(['edit_mode' => $editing])->get($page)->assertOk();
                }
            }
        }
    }

    public function test_the_calendar_leads_to_export_and_from_there_to_imports_and_back(): void
    {
        $this->actingAs(User::factory()->create());

        $this->get(route('calendar'))->assertSee(route('calendar.export'));
        $this->get(route('calendar.export'))->assertSee(route('calendar.subscriptions'));
        $this->get(route('calendar.subscriptions'))->assertSee(route('calendar.export'));
    }

    public function test_guests_are_sent_to_log_in(): void
    {
        foreach (['my.courses', 'preferences', 'user.show', 'user.files', 'user.files.download', 'calendar.export', 'badges.mine', 'badges.site'] as $route) {
            $this->get(route($route))->assertRedirect(route('login'));
        }
    }

    public function test_the_user_menu_leads_to_the_personal_pages(): void
    {
        $page = $this->actingAs(User::factory()->create())->get(route('dashboard'));

        foreach (['user.show', 'grades.overview', 'user.files', 'user.reports', 'preferences'] as $route) {
            $page->assertSee(route($route));
        }
    }

    public function test_a_preference_keeps_its_type_and_belongs_to_one_person(): void
    {
        [$one, $two] = User::factory()->count(2)->create();

        Preferences::set($one, 'x.flag', false);
        Preferences::set($one, 'x.list', ['a', 'b']);
        Preferences::set($one, 'x.list', ['c']);

        $this->assertFalse(Preferences::get($one->fresh(), 'x.flag', true));
        $this->assertSame(['c'], Preferences::get($one->fresh(), 'x.list'));
        $this->assertSame('standard', Preferences::get($two, 'x.flag', 'standard'));
        $this->assertDatabaseCount('user_preferences', 2);
    }

    public function test_visits_and_sign_ins_are_noted(): void
    {
        $course = Course::factory()->create();
        $student = User::factory()->enrolledIn($course)->create();
        $page = Activity::factory()->for($course)->page()->create();
        $hidden = Activity::factory()->for($course)->page()->hidden()->create();

        $this->post(route('login.store'), ['email' => $student->email, 'password' => 'password']);
        $this->assertNotNull($student->fresh()->last_login_at);
        $this->assertNotNull($student->fresh()->first_login_at);

        $this->actingAs($student);
        $this->get(route('activities.show', $page))->assertOk();
        $this->get(route('activities.show', $hidden))->assertNotFound();

        $this->assertNotNull($student->fresh()->last_access_at);
        $this->assertDatabaseHas('course_user_flags', ['user_id' => $student->id, 'course_id' => $course->id]);
        $this->assertSame([$page->id], DB::table('recent_items')->pluck('activity_id')->all());
    }

    public function test_another_browser_can_be_signed_out_but_only_your_own(): void
    {
        [$me, $other] = User::factory()->count(2)->create();
        $row = fn (string $id, User $user) => DB::table('sessions')->insert(['id' => $id, 'user_id' => $user->id, 'ip_address' => '203.0.113.9', 'user_agent' => 'Windows Firefox/140', 'payload' => '', 'last_activity' => now()->timestamp]);
        $row('mine', $me);
        $row('theirs', $other);

        $page = Livewire::actingAs($me)->test(Sessions::class)->assertSee('Firefox, Windows')->assertDontSeeHtml('mine\'');
        $page->call('signOut', hash('sha256', 'theirs'))->assertNotFound();
        Livewire::test(Sessions::class)->call('signOut', hash('sha256', 'mine'));

        $this->assertSame(['theirs'], DB::table('sessions')->pluck('id')->all());
    }

    public function test_calendar_preferences_change_the_calendar(): void
    {
        $user = User::factory()->create();

        Livewire::actingAs($user)->test(CalendarPreferences::class)
            ->set('max_events', '99')->call('save')->assertHasErrors('max_events')
            ->set('max_events', '1')->set('first_day', '0')->call('save')->assertHasNoErrors();

        CalendarEvent::factory()->count(3)->create(['user_id' => $user->id, 'starts_at' => now()->addDay()]);
        $this->assertCount(1, MonthCalendar::upcoming($user->fresh(), 21));
        $this->assertSame(0, CalendarSettings::firstDay($user->fresh()));
    }

    public function test_an_erased_person_leaves_nothing_personal_behind(): void
    {
        $user = User::factory()->create(['email' => 'gone@example.com']);
        $user->forceFill(['city' => 'Bondi', 'interests' => ['surf'], 'phone' => '1', 'calendar_token' => str_repeat('a', 40)])->save();
        $badge = Badge::factory()->create(['course_id' => null, 'status' => 'active']);
        Badges::give($badge, $user);
        DashboardLayout::add($user, 'text');
        Preferences::set($user, 'x', 1);
        CalendarEvent::factory()->create(['user_id' => $user->id]);

        $user->forceFill(['erased_at' => now()])->save();
        $user = $user->fresh();

        $this->assertSame([null, null, null, null, 'hidden'], [$user->city, $user->interests, $user->phone, $user->calendar_token, $user->email_visibility]);

        foreach (['dashboard_blocks', 'user_preferences', 'calendar_events'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
    }
}
