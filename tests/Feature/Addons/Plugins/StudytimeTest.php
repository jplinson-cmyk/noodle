<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Studytime\Livewire\CourseReport;
use Addons\Studytime\Livewire\Week;
use Addons\Studytime\Models\Day;
use Addons\Studytime\StudyTime;
use App\Accounts\ExportPersonalData;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\User;
use App\People\Accounts;
use App\Personal\DashboardLayout;
use App\Settings\Settings;
use App\Support\Modules;
use App\Support\Navigation;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\AddonTestCase;

/** Left out, because the plugin has none of it: activities, backup and restore of a course, duplicate and reset. */
class StudytimeTest extends AddonTestCase
{
    protected string $addon = 'studytime';

    private Course $course;

    private User $teacher;

    private User $assistant;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-06-10 12:00:00'); // a Wednesday
        $this->course = Course::factory()->create(['title' => 'Rivers', 'code' => 'RIV-1']);
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create(['name' => 'Tess Teacher']);
        $this->assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create(['name' => 'Asa Assistant']);
        $this->student = User::factory()->enrolledIn($this->course)->create(['name' => 'Sam Student']);
    }

    public function test_the_table_comes_and_goes(): void
    {
        $with = array_column(Schema::getTables(), 'name');
        app('migrator')->reset([$this->folder().'/migrations']);

        $this->assertSame(['studytime_days'], array_values(array_diff($with, array_column(Schema::getTables(), 'name'))));
    }

    public function test_who_may_open_the_pages(): void
    {
        $report = route('studytime.course', $this->course);
        $elsewhere = Course::factory()->create();
        $admin = User::factory()->admin()->create();

        $this->get(route('studytime.mine'))->assertRedirect(route('login'));
        $this->get($report)->assertRedirect(route('login'));

        // Nothing is stored yet, so this also shows that the empty pages open.
        foreach ([
            [$this->student, 403], [$this->assistant, 200], [$this->teacher, 200], [$admin, 200],
            [User::factory()->enrolledIn($elsewhere)->create(), 404], [User::factory()->enrolledIn($elsewhere, CourseRole::Teacher)->create(), 404],
        ] as [$person, $status]) {
            $this->actingAs($person)->get($report)->assertStatus($status);
            $this->get(route('studytime.mine'))->assertOk()->assertSee(['No study time yet', 'This is an estimate.', 'Reading on paper or in a downloaded file is not in it.']);
            Livewire::test(Week::class)->assertSee(['No study time in the last seven days.', 'This is an estimate.']);
            $this->assertContains('studytime.mine', array_column(Navigation::userMenu($person), 'route'));
            $this->assertSame($status === 200, in_array('studytime.course', array_column(Navigation::courseReports($this->course, $person), 'route'), true));
        }

        $this->actingAs($this->teacher)->get(route('studytime.course', $elsewhere))->assertNotFound();
        $this->assertMatchesRegularExpression('~<a href="'.preg_quote(route('courses.reports', $this->course), '~').'"[^>]*class="pill"[^>]* aria-current="page"~', $this->get($report)->getContent());
        Enrolment::where('user_id', $this->student->id)->update(['ended_at' => now()]);
        $this->get($report)->assertOk()->assertSee(['No students found', 'This is an estimate.']);
        $this->course->delete();
        $this->get($report)->assertNotFound();
    }

    public function test_the_download_asks_again(): void
    {
        Livewire::actingAs($this->teacher)->test(CourseReport::class, ['course' => $this->course])->call('download', 'html')->assertStatus(422);
        $page = Livewire::test(CourseReport::class, ['course' => $this->course]);
        Enrolment::where('user_id', $this->teacher->id)->update(['ended_at' => now()]);
        $this->actingAs($this->teacher->fresh());

        $page->call('download', 'csv')->assertNotFound();
        $this->assertDatabaseMissing('audit_events', ['name' => 'studytime.report.downloaded']);
    }

    #[DataProvider('gaps')]
    public function test_a_long_gap_ends_the_visit(int $gap, int $minutes): void
    {
        $this->opens($this->student, $this->course, '2026-06-09 10:00:00', date('Y-m-d H:i:s', strtotime('2026-06-09 10:00:00 UTC') + $gap * 60));

        $this->assertStored([['2026-06-09', $this->student, $this->course, $minutes]]);
    }

    /** @return array<string, array{int, int}> the last page counts for one minute, and so does each of two visits */
    public static function gaps(): array
    {
        return ['29 minutes' => [29, 30], '30 minutes' => [30, 31], '31 minutes' => [31, 2]];
    }

    public function test_one_page_is_one_minute(): void
    {
        $this->opens($this->student, $this->course, '2026-06-09 10:00:00');

        $this->assertStored([['2026-06-09', $this->student, $this->course, 1]]);
    }

    public function test_two_courses_in_turn_and_a_page_without_a_course(): void
    {
        $other = Course::factory()->create();
        Enrolment::factory()->for($other)->for($this->student)->create();

        $this->opens($this->student, $this->course, '2026-06-09 10:00:00', '2026-06-09 10:25:00');
        $this->opens($this->student, $other, '2026-06-09 10:10:00', '2026-06-09 10:50:00');
        $this->opens($this->student, null, '2026-06-09 10:30:00');

        // 10:00 to 10:10 and 10:25 to 10:30 here, 10:10 to 10:25 and the last minute there. The 20 minutes from 10:30 are nobody's.
        $this->assertStored([['2026-06-09', $this->student, $this->course, 15], ['2026-06-09', $this->student, $other, 16]]);
    }

    public function test_a_visit_over_midnight_in_the_time_zone_of_the_site(): void
    {
        Settings::set('timezone', 'Asia/Tokyo'); // midnight there is 15:00 UTC
        $this->opens($this->student, $this->course, '2026-06-08 14:50:00', '2026-06-08 15:20:00', '2026-06-08 15:25:00');

        $this->assertStored([['2026-06-08', $this->student, $this->course, 10], ['2026-06-09', $this->student, $this->course, 26]]);
    }

    public function test_only_students_count(): void
    {
        $learnsElsewhere = Course::factory()->create();
        Enrolment::factory()->for($learnsElsewhere)->for($this->teacher)->create();
        $visitor = User::factory()->create();

        foreach ([$this->teacher, $this->assistant, $visitor] as $person) {
            $this->opens($person, $this->course, '2026-06-09 10:00:00', '2026-06-09 10:20:00');
        }
        $this->opens($this->teacher, $learnsElsewhere, '2026-06-09 10:05:00');
        // Somebody who left was a student then.
        $this->opens($this->student, $this->course, '2026-06-09 10:00:00');
        Enrolment::where('user_id', $this->student->id)->update(['ended_at' => now()]);

        $this->assertStored([['2026-06-09', $this->teacher, $learnsElsewhere, 15], ['2026-06-09', $this->student, $this->course, 1]]);
    }

    public function test_it_counts_each_day_once_and_goes_on_where_it_stopped(): void
    {
        // An old event that is no page view does not make the first run start there.
        AuditEvent::factory()->create(['name' => 'submission.submitted', 'user_id' => $this->student->id, 'course_id' => $this->course->id, 'created_at' => '2025-01-01 10:00:00']);
        $this->opens($this->student, $this->course, '2026-06-05 10:00:00', '2026-06-05 10:10:00', '2026-06-09 10:00:00', '2026-06-10 11:00:00');
        $stored = [['2026-06-05', $this->student, $this->course, 11], ['2026-06-09', $this->student, $this->course, 1]];

        $this->assertStored($stored); // not today
        $this->assertStored($stored);

        // The total stays when the page views are gone.
        AuditEvent::where('created_at', '<', '2026-06-10')->delete();
        $this->travelTo('2026-06-11 02:29:00');
        $this->assertStored($stored);
        $this->travelTo('2026-06-11 02:30:00');
        $this->assertStored([...$stored, ['2026-06-10', $this->student, $this->course, 1]]);
    }

    public function test_it_runs_every_night(): void
    {
        $schedule = new Schedule;
        array_map(fn (\Closure $register) => $register($schedule), Modules::schedules());
        $task = collect($schedule->events())->firstWhere('description', 'studytime-days');

        $this->assertSame('30 2 * * *', $task->expression);
        $this->assertTrue($task->withoutOverlapping);
        $this->opens($this->student, $this->course, '2026-06-09 10:00:00');
        $task->run(app());
        $this->assertSame(1, Day::count());
    }

    public function test_the_last_day_far_from_the_clock_of_the_server(): void
    {
        $this->assertSame('2026-06-09', StudyTime::until()->toDateString());
        $this->actingAs($this->student)->get(route('studytime.mine'))->assertSee('It goes up to yesterday, 9 June.');

        // Nine in the morning in Tokyo, and the run is at half past eleven.
        Settings::set('timezone', 'Asia/Tokyo');
        $this->travelTo('2026-06-10 00:00:00');
        $this->assertSame('2026-06-08', StudyTime::until()->toDateString());
        $this->get(route('studytime.mine'))->assertSee('It goes up to 8 June.');
        $this->travelTo('2026-06-10 02:30:00');
        $this->assertSame('2026-06-09', StudyTime::until()->toDateString());

        // On this clock midnight is only half an hour before the run, and a visit can go on for so long.
        Settings::set('timezone', 'Etc/GMT+2');
        $this->assertSame('2026-06-09', StudyTime::until()->toDateString());
        Settings::set('timezone', 'America/St_Johns');
        $this->assertSame('2026-06-08', StudyTime::until()->toDateString());
    }

    public function test_a_student_sees_only_their_own_time(): void
    {
        $other = Course::factory()->create(['title' => 'Old maps']);
        $mate = User::factory()->enrolledIn($this->course)->create();
        $this->store($this->student, $this->course, ['2026-06-09' => 75, '2026-06-03' => 5, '2026-06-02' => 40, '2026-03-18' => 7, '2026-03-17' => 100]);
        $this->store($this->student, $other, ['2026-06-09' => 20]);
        $this->store($mate, $this->course, ['2026-06-09' => 333]);

        $this->actingAs($this->student)->get(route('studytime.mine'))->assertOk()
            ->assertSeeInOrder([
                'Last seven days', '1 h 40 min', 'Tue 9 Jun', '1 h 35 min', 'Mon 8 Jun', '0 min', 'Wed 3 Jun', '5 min',
                'In each course, in total', '4 h 7 min', 'Old maps', '20 min', 'Rivers', '3 h 47 min',
                'Last twelve weeks', '2 h 27 min', '3 Jun – 9 Jun', '1 h 40 min', '27 May – 2 Jun', '40 min', '18 Mar – 24 Mar', '7 min',
                'How this is counted', 'This is an estimate.',
            ])
            ->assertDontSee(['5 h 33 min', 'Tue 2 Jun']);

        Livewire::test(Week::class)->assertSeeInOrder(['Study time this week', '1 h 40 min', 'Tue 9 Jun', '1 h 35 min', 'It goes up to yesterday, 9 June.']);
        DashboardLayout::add($this->student, 'studytime');
        $this->get(route('dashboard'))->assertOk();
    }

    public function test_the_report_of_a_course(): void
    {
        $late = User::factory()->enrolledIn($this->course)->create(['name' => 'Ada First']);
        $this->store($this->student, $this->course, ['2026-06-09' => 60, '2026-05-13' => 5, '2026-05-12' => 100]);
        $this->store($this->student, Course::factory()->create(), ['2026-06-09' => 500]);

        $page = Livewire::actingAs($this->teacher)->test(CourseReport::class, ['course' => $this->course])
            ->assertSeeInOrder(['Ada First', '0 min', '0 min', 'Sam Student', '1 h 5 min', '2 h 45 min', 'How this is counted'])
            ->assertDontSee(['Tess Teacher', 'Asa Assistant']);

        $file = $page->call('download', 'csv')->assertFileDownloaded('riv-1-study-time.csv');
        $csv = base64_decode($file->effects['download']['content']);
        $this->assertStringContainsString("{$late->email},0,0", $csv);
        $this->assertStringContainsString("{$this->student->email},65,165", $csv);
        $this->assertDatabaseHas('audit_events', ['name' => 'studytime.report.downloaded', 'course_id' => $this->course->id, 'user_id' => $this->teacher->id]);
        $page->call('download', 'xlsx')->assertFileDownloaded('riv-1-study-time.xlsx');
    }

    public function test_separate_groups(): void
    {
        $this->course->update(['group_mode' => 'separate']);
        $mate = User::factory()->enrolledIn($this->course)->create(['name' => 'Mia Mate']);
        [$mine, $others] = [Group::factory()->for($this->course)->create(['name' => 'North']), Group::factory()->for($this->course)->create(['name' => 'South'])];
        Groups::add($mine, [$this->assistant->id, $this->student->id]);
        Groups::add($others, [$mate->id]);

        $page = Livewire::actingAs($this->assistant)->test(CourseReport::class, ['course' => $this->course])
            ->assertSee(['Sam Student', 'North'])->assertDontSee(['Mia Mate', 'South']);
        $csv = base64_decode($page->call('download', 'csv')->effects['download']['content']);
        $this->assertStringContainsString($this->student->email, $csv);
        $this->assertStringNotContainsString($mate->email, $csv);
        $page->set('group', (string) $others->id)->assertDontSee(['Mia Mate', 'Sam Student']);

        Livewire::actingAs($this->teacher)->test(CourseReport::class, ['course' => $this->course])->assertSee(['Mia Mate', 'Sam Student'])
            ->set('group', (string) $others->id)->assertSee('Mia Mate')->assertDontSee('Sam Student');
    }

    public function test_the_report_cannot_be_reached_by_id_or_group_from_outside(): void
    {
        $elsewhere = Course::factory()->create();
        $foreign = Group::factory()->for($elsewhere)->create();
        Groups::add($foreign, [User::factory()->enrolledIn($elsewhere)->create(['name' => 'Far Away'])->id]);

        Livewire::actingAs($this->student)->test(CourseReport::class, ['course' => $this->course])->assertForbidden();
        Livewire::actingAs(User::factory()->enrolledIn($elsewhere, CourseRole::Teacher)->create())->test(CourseReport::class, ['course' => $this->course])->assertNotFound();
        Livewire::actingAs($this->teacher)->test(CourseReport::class, ['course' => $this->course])
            ->set('group', (string) $foreign->id)->assertDontSee('Far Away')->assertDontSee('Sam Student');
    }

    public function test_a_big_course_costs_no_query_for_each_person(): void
    {
        $count = function (): array {
            Day::query()->delete();
            $queries = 0;
            DB::listen(function () use (&$queries): void {
                $queries++;
            });
            StudyTime::fill();
            $fill = $queries;
            Livewire::actingAs($this->teacher)->test(CourseReport::class, ['course' => $this->course]);

            return [$fill, $queries - $fill];
        };

        $this->opens($this->student, $this->course, '2026-06-09 10:00:00');
        $count(); // the teacher's own enrolments are read once
        $one = $count();
        foreach (User::factory()->enrolledIn($this->course)->count(12)->create() as $person) {
            $this->opens($person, $this->course, '2026-06-09 10:00:00', '2026-06-09 10:03:00');
        }

        $this->assertSame($one, $count());
        $this->assertSame(13, Day::count());
    }

    public function test_your_data_and_erasing(): void
    {
        $mate = User::factory()->enrolledIn($this->course)->create();
        $this->store($this->student, $this->course, ['2026-06-08' => 12]);
        $this->store($mate, $this->course, ['2026-06-08' => 34]);

        $data = json_decode(json_encode(ExportPersonalData::data($this->student)), true);
        $this->assertSame([['course' => 'Rivers', 'day' => '2026-06-08', 'minutes' => 12]], $data['study_time']);

        // The log keeps yesterday, so the next run must not bring them back.
        $this->opens($this->student, $this->course, '2026-06-09 10:00:00');
        $this->opens($mate, $this->course, '2026-06-09 10:00:00');
        Accounts::erase($this->student);
        $this->assertSame([$mate->id], Day::pluck('user_id')->all());
        $this->assertStored([['2026-06-08', $mate, $this->course, 34], ['2026-06-09', $mate, $this->course, 1]]);
    }

    private function opens(User $person, ?Course $course, string ...$times): void
    {
        foreach ($times as $time) {
            AuditEvent::factory()->create(['name' => $course ? 'activity.viewed' : 'user.login', 'user_id' => $person->id, 'course_id' => $course?->id, 'created_at' => $time]);
        }
    }

    /** @param  array<string, int>  $days */
    private function store(User $person, Course $course, array $days): void
    {
        foreach ($days as $day => $minutes) {
            Day::create(['user_id' => $person->id, 'course_id' => $course->id, 'day' => $day, 'minutes' => $minutes]);
        }
    }

    /** @param  list<array{string, User, Course, int}>  $expected  what the table holds after a run */
    private function assertStored(array $expected): void
    {
        StudyTime::fill();

        $this->assertEqualsCanonicalizing(
            array_map(fn (array $row) => "{$row[0]} person {$row[1]->id} course {$row[2]->id}: {$row[3]}", $expected),
            Day::all()->map(fn (Day $row) => "{$row->day} person {$row->user_id} course {$row->course_id}: {$row->minutes}")->all(),
        );
    }
}
