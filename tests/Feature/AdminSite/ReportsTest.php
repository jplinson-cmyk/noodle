<?php

namespace Tests\Feature\AdminSite;

use App\Audit\Audit;
use App\Livewire\Admin\AuditLog;
use App\Livewire\Admin\Site\ConfigChanges;
use App\Livewire\Admin\Site\Plugins;
use App\Livewire\Admin\Site\SecurityReport;
use App\Livewire\Admin\SiteSettings;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\Section;
use App\Models\Submission;
use App\Models\User;
use App\Settings\SecurityChecks;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\TestCase;

class ReportsTest extends TestCase
{
    use RefreshDatabase;

    public function test_logs_filter_by_course_and_by_day_in_the_readers_time_zone(): void
    {
        $this->actingAs(User::factory()->admin()->create(['timezone' => 'America/New_York']));
        $biology = Course::factory()->create(['title' => 'Biology', 'code' => 'BIO1']);
        // 02:00 UTC on the 2nd is still the 1st in New York.
        AuditEvent::factory()->create(['name' => 'course.updated', 'course_id' => $biology->id, 'data' => ['note' => 'late-evening'], 'created_at' => '2026-03-02 02:00:00']);
        AuditEvent::factory()->create(['name' => 'course.updated', 'course_id' => null, 'data' => ['note' => 'next-morning'], 'created_at' => '2026-03-02 15:00:00']);

        Livewire::test(AuditLog::class)->assertSee(['late-evening', 'next-morning'])
            ->set('course', 'bio')->assertSee('late-evening')->assertDontSee('next-morning')
            ->call('clear')->set('from', '2026-03-01')->set('to', '2026-03-01')->assertSee('late-evening')->assertDontSee('next-morning')
            ->set('to', '')->set('from', '2026-03-02')->assertSee('next-morning')->assertDontSee('late-evening')
            ->set('from', 'nonsense')->assertSee(['late-evening', 'next-morning'])
            ->set('event', 'user.login')->assertSee('No events match');
    }

    public function test_the_csv_follows_the_filters_and_cannot_run_formulas(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $bad = User::factory()->create(['name' => '=HYPERLINK("x")']);
        AuditEvent::factory()->create(['name' => 'grade.changed', 'user_id' => $bad->id, 'data' => ['points' => 4]]);
        AuditEvent::factory()->create(['name' => 'user.login', 'user_id' => $bad->id, 'data' => null]);

        $csv = $this->get(route('admin.audit.export', ['event' => 'grade.changed', 'person' => ['x']]))->assertOk()->streamedContent();

        $this->assertStringContainsString("'=HYPERLINK", $csv);
        $this->assertStringContainsString('Points: 4', $csv);
        $this->assertStringNotContainsString('User login', $csv);
    }

    public function test_the_log_names_the_people_an_event_is_about_but_not_the_owner_of_anonymous_work(): void
    {
        $admin = User::factory()->admin()->create(['name' => 'Ada Admin']);
        [$ana, $ben] = User::factory()->count(2)->sequence(['name' => 'Ana Reef'], ['name' => 'Ben Stone'])->create()->all();
        $course = Course::factory()->create(['title' => 'Biology']);
        $essay = Activity::factory()->for($course)->assignment(['blind' => true])->create(['title' => 'Blind essay']);
        $this->actingAs($admin);
        Audit::log('user.suspended', $ana);
        Audit::log('group.member_added', null, $course, ['name' => 'Red', 'people' => [$ana->id, (string) $ben->id]]);
        Audit::log('backup.downloaded', $course, $course, ['people' => true]);
        Audit::log('grade.changed', Submission::factory()->submitted()->for($essay)->for($ana)->create(), $course, ['student_id' => $ana->id]);

        $page = Livewire::test(AuditLog::class)->assertDontSee(['User #', 'Student Id'])->assertSee(['Course: Biology', 'Submission: Blind essay', 'People: yes']);
        $affected = fn (Testable $page) => array_column($page->viewData('about'), 'affected');
        $this->assertSame(['Name hidden', null, 'Ana Reef, Ben Stone', 'Ana Reef'], $affected($page));

        $csv = str_replace('"', '', $this->get(route('admin.audit.export'))->assertOk()->streamedContent());
        $this->assertStringContainsString('Ada Admin,Ana Reef,User suspended,', $csv);
        $this->assertStringContainsString('Ada Admin,Name hidden,Grade changed,', $csv);

        $essay->assignment->update(['revealed_at' => now()]);
        $this->assertSame([null, 'Ana Reef'], array_slice($affected(Livewire::test(AuditLog::class)), 0, 2)); // the download above is the newest event
    }

    public function test_setting_changes_show_old_and_new_in_words(): void
    {
        $this->actingAs(User::factory()->admin()->create(['name' => 'Ada Admin']));
        Settings::change('registration_open', true);
        Settings::change('default_home', 'courses');
        Settings::change('front_items_guest', ['search']);
        AuditEvent::factory()->create(['name' => 'user.login', 'data' => null]);

        Livewire::test(ConfigChanges::class)
            ->assertSeeInOrder(['Front page for visitors', 'Front page summary, List of courses', 'Course search', 'Start page', 'Dashboard', 'My courses', 'Ada Admin', 'People can create their own account', 'No', 'Yes'])
            ->assertDontSee('User login');
    }

    public function test_many_changes_of_one_list_look_its_choices_up_once(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        [$arts, $science] = Category::factory()->count(2)->sequence(['name' => 'Arts'], ['name' => 'Science'])->create()->all();

        foreach ([$arts, $science, $arts, $science] as $category) {
            Settings::change('course_default_category', $category->id);
        }

        DB::enableQueryLog();
        Livewire::test(ConfigChanges::class)->assertSeeInOrder(['Category', 'Arts', 'Science']);
        $this->assertCount(1, array_filter(DB::getQueryLog(), fn (array $query) => str_contains($query['query'], '"categories"')));
    }

    public function test_security_checks_follow_the_settings(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $status = fn (string $key) => collect(SecurityChecks::all())->firstWhere('key', $key)['status'];

        $this->assertSame('warning', $status('password')); // nothing saved, so nothing enforced
        Livewire::test(SiteSettings::class, ['page' => 'security'])->call('save')->assertHasNoErrors();
        $this->assertSame('ok', $status('password'));
        $this->assertSame('ok', $status('registration'));
        $this->assertSame('warning', $status('admins'));
        $this->assertSame('warning', $status('mail'));

        Settings::set('password_min_length', 8);
        Settings::set('registration_open', true);
        config(['mail.default' => 'smtp']);
        $this->assertSame('warning', $status('password'));
        $this->assertSame('warning', $status('registration'));
        $this->assertSame('ok', $status('mail'));

        Settings::set('allowed_email_domains', 'school.example');
        $this->assertSame('ok', $status('registration'));

        Livewire::test(SecurityReport::class)->assertSee(['Password rules', 'Warning', 'Fix this', route('admin.tasks')]);
    }

    public function test_an_activity_type_is_switched_off_and_on(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        $section = Section::factory()->create();
        $add = route('activities.create', [$section->course, $section, 'quiz']);

        $page = Livewire::test(Plugins::class)->assertSee('quiz')->set('enabled.quiz', false);
        $this->assertSame(['quiz'], Settings::get('disabled_activity_types'));
        $this->get($add)->assertNotFound();
        $page->set('enabled.quiz', true);
        $this->assertSame([], Settings::get('disabled_activity_types'));
        $this->get($add)->assertOk();
        $this->assertSame(2, AuditEvent::where('name', 'settings.changed')->count());

        $page->set('enabled.nothing', false)->assertNotFound();
        $this->assertSame([], Settings::get('disabled_activity_types'));
    }

    public function test_only_views_and_log_ins_expire_after_the_chosen_days(): void
    {
        foreach (['user.login', 'activity.viewed', 'grade.changed'] as $name) {
            AuditEvent::factory()->create(['name' => $name, 'created_at' => now()->subDays(40)]);
        }

        Settings::set('audit_retention_days', 0);
        $this->assertSame(0, (new AuditEvent)->pruneAll());
        Settings::set('audit_retention_days', 30);
        $this->assertSame(2, (new AuditEvent)->pruneAll());
        $this->assertSame(['grade.changed'], AuditEvent::pluck('name')->all());
    }

    public function test_reports_and_switches_refuse_a_manager(): void
    {
        $this->actingAs(User::factory()->manager()->create());

        foreach ([AuditLog::class, ConfigChanges::class, SecurityReport::class, Plugins::class] as $page) {
            Livewire::test($page)->assertForbidden();
        }
    }
}
