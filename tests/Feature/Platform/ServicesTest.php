<?php

namespace Tests\Feature\Platform;

use App\Activities\ActivityTypes;
use App\Audit\Audit;
use App\Enums\CourseRole;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\User;
use App\Settings\Settings;
use App\Support\LocalTime;
use App\Support\Markdown;
use App\Support\Modules;
use App\Support\Navigation;
use Flux\Flux;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use InvalidArgumentException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Tests\TestCase;

class ServicesTest extends TestCase
{
    use RefreshDatabase;

    public function test_settings_start_at_their_defaults_and_keep_their_type(): void
    {
        $this->assertFalse(Settings::get('registration_open'));
        $this->assertNull(Settings::get('support_email'));

        Settings::set('registration_open', true);
        Settings::set('max_upload_mb', 5);
        Settings::set('support_email', 'help@example.com');
        Settings::set('support_email', null);

        $this->assertTrue(Settings::get('registration_open'));
        $this->assertSame(5, Settings::get('max_upload_mb'));
        $this->assertNull(Settings::get('support_email'));
    }

    public function test_reading_settings_costs_one_query(): void
    {
        DB::enableQueryLog();

        foreach (array_keys(Settings::DEFAULTS) as $key) {
            Settings::get($key);
        }

        $this->assertCount(1, DB::getQueryLog());
    }

    public function test_an_unknown_setting_is_refused(): void
    {
        $this->expectException(InvalidArgumentException::class);
        Settings::set('mail_password', 'x');
    }

    public function test_markdown_never_lets_html_or_scripts_through(): void
    {
        $html = (string) Markdown::render("# Hi\n\n<script>alert(1)</script><img src=x onerror=alert(1)>\n\n[bad](javascript:alert(1)) [ok](https://example.com)");

        $this->assertStringContainsString('<h1>Hi</h1>', $html);
        $this->assertStringContainsString('href="https://example.com"', $html);
        $this->assertStringNotContainsString('<script', $html);
        $this->assertStringNotContainsString('onerror', $html);
        $this->assertStringNotContainsString('javascript:', $html);
        $this->assertSame('', trim((string) Markdown::render(null)));
    }

    public function test_times_go_to_utc_and_back_in_the_persons_own_timezone(): void
    {
        $user = User::factory()->make(['timezone' => 'America/New_York']);
        $utc = LocalTime::toUtc('2026-07-01T09:30', $user);

        $this->assertSame('2026-07-01 13:30:00 UTC', $utc->format('Y-m-d H:i:s T'));
        $this->assertSame('2026-07-01T09:30', LocalTime::forInput($utc, $user));
        $this->assertSame('1 Jul 2026, 09:30 EDT', LocalTime::display($utc, $user));
        $this->assertSame('2026-07-01T09:30', LocalTime::forInput(Carbon::parse('2026-07-01 13:30'), $user));

        $this->assertNull(LocalTime::toUtc('', $user));
        $this->assertNull(LocalTime::forInput(null));
        $this->assertNull(LocalTime::display(null));
    }

    public function test_the_timezone_falls_back_to_the_signed_in_person_then_the_site(): void
    {
        Settings::set('timezone', 'Asia/Tokyo');
        $this->assertSame('2026-07-01 00:00', LocalTime::toUtc('2026-07-01T09:00')->format('Y-m-d H:i'));

        $this->actingAs(User::factory()->create());
        $this->assertSame('2026-07-01 00:00', LocalTime::toUtc('2026-07-01T09:00')->format('Y-m-d H:i'));

        $this->actingAs(User::factory()->create(['timezone' => 'Europe/Paris']));
        $this->assertSame('2026-07-01 07:00', LocalTime::toUtc('2026-07-01T09:00')->format('Y-m-d H:i'));
    }

    public function test_the_audit_log_keeps_who_what_and_where(): void
    {
        $user = User::factory()->create();
        $course = Course::factory()->create();
        Audit::log('course.created', $course, $course);
        $this->actingAs($user);
        Audit::log('course.updated', $course, $course, ['title' => ['old' => 'A', 'new' => 'B']]);

        [$system, $person] = AuditEvent::orderBy('id')->get();

        $this->assertNull($system->user_id);
        $this->assertNull($system->data);
        $this->assertSame($user->id, $person->user_id);
        $this->assertSame($course->id, $person->course_id);
        $this->assertSame('course', $person->subject_type);
        $this->assertSame('B', $person->data['title']['new']);
        $this->assertNull($person->ip_address);
    }

    public function test_a_sign_in_is_logged_with_its_address(): void
    {
        $user = User::factory()->create();
        $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password']);

        $event = AuditEvent::where('name', 'user.login')->sole();

        $this->assertSame($user->id, $event->user_id);
        $this->assertSame($user->id, $event->subject_id);
        $this->assertSame('127.0.0.1', $event->ip_address);
    }

    public function test_every_activity_type_is_registered_and_complete(): void
    {
        $types = ActivityTypes::all();

        $this->assertEqualsCanonicalizing([
            'page', 'link', 'file', 'folder', 'label', 'book', 'choice', 'subsection', 'assignment', 'quiz', 'workshop', 'lesson',
            'forum', 'feedback', 'glossary', 'wiki', 'database', 'lti',
        ], array_keys($types));

        foreach ($types as $key => $type) {
            $this->assertSame($key, ActivityTypes::get($key)->key());
            $this->assertTrue(view()->exists($type->settingsView()), $type->settingsView());
            $this->assertContains('none', $type->completionRules());
            $this->assertContains($type->category(), ['assessment', 'collaboration', 'communication', 'interactive', 'resource', 'other']);
            $this->assertTrue(Flux::componentExists("icon.{$type->icon()}"), $type->icon());
        }

        $this->expectException(NotFoundHttpException::class);
        ActivityTypes::get('nonsense');
    }

    public function test_navigation_offers_only_what_the_person_may_open_and_real_routes(): void
    {
        $course = Course::factory()->create();
        $admin = User::factory()->admin()->create();
        $student = User::factory()->enrolledIn($course)->create();
        $teacher = User::factory()->enrolledIn($course, CourseRole::Teacher)->create();
        $routes = fn (array $items) => array_column($items, 'route');

        $this->assertContains('admin.settings.page', $routes(Navigation::admin($admin)));
        $this->assertSame([], Navigation::admin($teacher));
        $this->assertSame([], Navigation::admin($student));

        $this->assertContains('grades.course', $routes(Navigation::course($course, $teacher)));
        $this->assertNotContains('grades.course', $routes(Navigation::course($course, $student)));
        $this->assertContains('courses.participants', $routes(Navigation::course($course, $student)));
        Settings::set('students_see_participants', false);
        $this->assertNotContains('courses.participants', $routes(Navigation::course($course, $student)));
        $this->assertContains('grades.mine', $routes(Navigation::course($course, $student)));

        $orders = array_column(Navigation::userMenu($admin), 'order');
        $this->assertSame(collect($orders)->sort()->values()->all(), $orders);

        // A menu leaves out an item whose route is missing, so look at what the modules asked for.
        foreach (['user_menu', 'admin', 'course_nav', 'course_reports'] as $menu) {
            foreach (Modules::get($menu) as $item) {
                $this->assertTrue(Route::has($item['route']), "{$menu}: {$item['route']}");
            }
        }

        foreach ([...Navigation::course($course, $admin), ...Navigation::course($course, $student)] as $item) {
            $this->assertNotEmpty(route($item['route'], $course));
        }
    }

    public function test_old_views_and_sign_ins_are_pruned_and_nothing_else(): void
    {
        foreach (['activity.viewed', 'user.login', 'grade.changed'] as $name) {
            AuditEvent::factory()->create(['name' => $name, 'created_at' => now()->subDays(181)]);
            AuditEvent::factory()->create(['name' => $name]);
        }

        $commands = collect(app(Schedule::class)->events())->pluck('command')->implode("\n");
        $this->assertStringContainsString('model:prune', $commands);

        $this->artisan('model:prune', ['--model' => [AuditEvent::class]])->assertSuccessful();

        $this->assertEqualsCanonicalizing(
            ['activity.viewed', 'user.login', 'grade.changed', 'grade.changed'],
            AuditEvent::pluck('name')->all(),
        );
    }

    public function test_mail_carries_the_site_name_an_admin_chose(): void
    {
        Settings::set('site_name', 'River School');
        User::factory()->create()->notifyNow(new ResetPassword('token'));

        $mail = app('mailer')->getSymfonyTransport()->messages()->sole()->getOriginalMessage();

        $this->assertStringContainsString('River School', $mail->getHtmlBody());
        $this->assertSame('River School', $mail->getFrom()[0]->getName());
    }

    public function test_a_running_queue_worker_picks_up_a_new_site_name(): void
    {
        $user = User::factory()->create();
        $user->notifyNow(new ResetPassword('token')); // The mailer now exists, as it does in a worker after its first mail.

        Settings::set('site_name', 'River School');
        $user->notifyNow(new ResetPassword('token'));

        $mail = app('mailer')->getSymfonyTransport()->messages()->last()->getOriginalMessage();

        $this->assertStringContainsString('River School', $mail->getHtmlBody());
        $this->assertSame('River School', $mail->getFrom()[0]->getName());
    }
}
