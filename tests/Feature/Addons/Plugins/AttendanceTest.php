<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Attendance\Attendance;
use Addons\Attendance\AttendanceType;
use Addons\Attendance\Livewire\Register;
use Addons\Attendance\Livewire\Report;
use Addons\Attendance\Livewire\View;
use Addons\Attendance\Models\Mark;
use Addons\Attendance\Models\Session;
use Addons\Attendance\Models\Sheet;
use Addons\Attendance\Status;
use App\Accounts\ExportPersonalData;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Content\Outline;
use App\Courses\ResetCourse;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\Grade;
use App\Models\Group;
use App\Models\Section;
use App\Models\User;
use App\People\Accounts;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use Tests\AddonTestCase;

class AttendanceTest extends AddonTestCase
{
    protected string $addon = 'attendance';

    private Course $course;

    private Section $section;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-10-07 12:00:00'); // a Wednesday
        $this->course = Course::factory()->create();
        $this->section = Section::factory()->for($this->course)->create();
    }

    /** @param  array<string, mixed>  $values */
    private function person(string $role = 'student', array $values = []): User
    {
        return match ($role) {
            'admin' => User::factory()->admin()->create($values),
            'stranger' => User::factory()->enrolledIn(Course::factory()->create())->create($values),
            'teacher elsewhere' => User::factory()->enrolledIn(Course::factory()->create(), CourseRole::Teacher)->create($values),
            default => User::factory()->enrolledIn($this->course, CourseRole::from($role))->create($values),
        };
    }

    /** @param  list<User>  $people */
    private function group(string $name, array $people = []): Group
    {
        $group = Group::firstOrCreate(['course_id' => $this->course->id, 'name' => $name], ['visibility' => 'all']);
        Groups::add($group, array_map(fn (User $person) => $person->id, $people));

        return $group;
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $values
     */
    private function activity(array $settings = [], array $values = []): Activity
    {
        $activity = Activity::factory()->for($this->section)->create(['type' => 'attendance', 'title' => 'Biology class', ...$values]);
        $type = app(AttendanceType::class);
        $type->save($activity, $settings + $type->defaults());

        return $activity->fresh();
    }

    private function meeting(Activity $activity, string $start = '2026-10-07 10:00:00', ?Group $group = null): Session
    {
        return Session::create(['activity_id' => $activity->id, 'group_id' => $group?->id, 'starts_at' => $start, 'minutes' => 60]);
    }

    private function mark(Session $session, User $student, Status $status, ?User $by = null): void
    {
        $by ??= $this->person('teacher');
        Attendance::mark($session->fresh(), Attendance::students($session->fresh(), $by)->whereKey($student->id), $status, $by);
    }

    private function open(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as->fresh())->test(View::class, ['activity' => $activity->fresh()]);
    }

    private function register(Session $session, User $as): Testable
    {
        return Livewire::actingAs($as->fresh())->test(Register::class, ['session' => $session->fresh()]);
    }

    private function report(Activity $activity, User $as): Testable
    {
        return Livewire::actingAs($as->fresh())->test(Report::class, ['activity' => $activity->fresh()]);
    }

    private function grade(Activity $activity, User $student): ?float
    {
        $points = Grade::where('grade_item_id', $activity->gradeItem()->sole()->id)->where('user_id', $student->id)->value('points');

        return $points === null ? null : (float) $points;
    }

    private function isDone(Activity $activity, User $person): bool
    {
        return ActivityCompletion::where('activity_id', $activity->id)->where('user_id', $person->id)->exists();
    }

    public function test_the_tables_come_and_go_together(): void
    {
        $tables = ['attendance_sheets', 'attendance_sessions', 'attendance_marks'];
        $this->assertSame([true, true, true], array_map(Schema::hasTable(...), $tables));

        app('migrator')->reset([$this->folder().'/migrations']);

        $this->assertSame([false, false, false], array_map(Schema::hasTable(...), $tables));
    }

    public function test_from_the_settings_to_the_result_of_a_student(): void
    {
        [$teacher, $anna, $bert] = [$this->person('teacher'), $this->person(values: ['name' => 'Anna']), $this->person(values: ['name' => 'Bert'])];

        Livewire::actingAs($teacher)->test(CreateActivity::class, ['course' => $this->course, 'section' => $this->section, 'type' => 'attendance'])
            ->assertSee('Points for present')->assertDontSee('Grade to pass')
            ->set('title', 'Biology class')->set('settings.points_late', '3')->call('save')->assertHasErrors('settings.points_late')
            ->set('settings.points_late', '1')->set('settings.points_present', '0')->call('save')->assertHasErrors('settings.points_present')
            ->set('settings.points_present', '2')->set('settings.graded', true)->assertSee('Grade to pass')
            ->set('settings.pass_points', '101')->call('save')->assertHasErrors('settings.pass_points')
            ->set('settings.pass_points', '60')->set('completion_rule', 'passed')->call('save')->assertHasNoErrors();
        $activity = Activity::where('type', 'attendance')->sole();
        $this->assertSame([100.0, 60.0], [(float) $activity->gradeItem->max_points, (float) $activity->gradeItem->pass_points]);

        $this->open($activity, $teacher)->assertSee('No sessions yet')->call('edit')->assertSet('starts_at', '2026-10-07T13:00')
            ->set('starts_at', '2026-10-07T09:00')->set('note', 'Room 12')->call('save')->assertHasNoErrors()
            ->assertSee('Room 12')->assertSee('No register yet');
        $session = Session::sole();

        $this->actingAs($teacher)->get(route('attendance.register', $session))->assertOk()->assertSee('Anna')->assertSee('Bert');
        $this->register($session, $teacher)
            ->call('mark', $anna->id, 'late')->assertSet("marks.{$anna->id}", 'late')->assertSet("marks.{$bert->id}", '')
            ->call('markRest', 'present')->assertSet("marks.{$anna->id}", 'late')->assertSet("marks.{$bert->id}", 'present')
            ->assertDontSee('Mark the rest as present')
            ->set("notes.{$anna->id}", 'Missed the bus')->call('saveNote', $anna->id)->assertHasNoErrors();
        $this->assertNotNull($session->fresh()->taken_at);
        $this->assertSame([$teacher->id, $teacher->id], [$session->fresh()->taken_by, Mark::where('user_id', $anna->id)->value('marked_by')]);

        $this->open($activity, $anna)->assertSee('50.00%')->assertSee('Late')->assertSee('Missed the bus')->assertSee('Room 12')->assertDontSee('Bert');
        $this->open($activity, $bert)->assertSee('100.00%')->assertDontSee('Missed the bus');
        $this->actingAs($anna)->get(route('activities.show', $activity))->assertOk()->assertSee('50.00%');
        $this->assertSame([50.0, 100.0], [$this->grade($activity, $anna), $this->grade($activity, $bert)]);
        $this->assertSame([false, true], [$this->isDone($activity, $anna), $this->isDone($activity, $bert)]);

        $this->report($activity, $teacher)->assertSeeInOrder(['Anna', '50.00%', 'Late', 'Bert', '100.00%', 'Present']);
    }

    public function test_the_settings_can_be_changed_later(): void
    {
        [$teacher, $student] = [$this->person('teacher'), $this->person()];
        $activity = $this->activity();
        $this->mark($this->meeting($activity), $student, Status::Late);
        $this->assertNull($activity->gradeItem);
        $form = fn () => Livewire::actingAs($teacher)->test(EditActivity::class, ['activity' => $activity->fresh()]);

        $form()->assertSet('settings.points_present', '2')->set('settings.graded', true)->call('save')->assertHasNoErrors();
        $this->assertSame(50.0, $this->grade($activity, $student), 'the marks that were there count at once');

        $form()->assertSet('settings.graded', true)->set('settings.points_present', '4')->call('save')->assertHasNoErrors();
        $this->assertSame(25.0, $this->grade($activity, $student));

        $form()->set('completion_rule', 'passed')->set('settings.pass_points', '20')->call('save')->assertHasNoErrors();
        $this->assertTrue($this->isDone($activity, $student));

        $form()->set('settings.graded', false)->call('save')->assertHasErrors('completion_rule');
        $form()->set('settings.graded', false)->set('completion_rule', 'none')->call('save')->assertHasNoErrors();
        $this->assertNull($activity->fresh()->gradeItem);
        $this->assertSame(1, Mark::count());
    }

    public function test_a_series_keeps_its_time_when_the_clock_changes(): void
    {
        $teacher = $this->person('teacher', ['timezone' => 'Europe/Berlin']);
        $activity = $this->activity();
        $form = fn () => $this->open($activity, $teacher)->call('edit')->set('starts_at', '2026-10-19T09:00')->set('repeats', true)->assertSet('days', ['1']);

        $form()->set('until', '2026-10-19')->call('save')->assertHasErrors('until');
        $form()->set('days', ['1', '3'])->set('until', '2026-10-28')->call('save')->assertHasNoErrors();

        // In Berlin the clock goes back on 25 October.
        $starts = fn () => Session::orderBy('starts_at')->get()->map(fn (Session $session) => $session->starts_at->format('m-d H:i'))->all();
        $all = ['10-19 07:00', '10-21 07:00', '10-26 08:00', '10-28 08:00'];
        $this->assertSame($all, $starts());

        // The same plan again, of a colleague or a second click, adds only what is missing.
        $form()->set('days', ['1', '3'])->set('until', '2026-11-02')->call('save')->assertHasNoErrors();
        $this->assertSame([...$all, '11-02 08:00'], $starts());
        $this->assertSame([4, 1], AuditEvent::where('name', 'attendance.sessions_added')->orderBy('id')->get()->map(fn (AuditEvent $event) => $event->data['sessions'])->all());
    }

    public function test_a_series_has_a_limit(): void
    {
        [$teacher, $activity] = [$this->person('teacher'), $this->activity()];
        $form = fn () => $this->open($activity, $teacher)->call('edit')->set('starts_at', '2027-01-01T09:00')->set('repeats', true)->set('days', ['1', '2', '3', '4', '5', '6', '7']);

        $form()->set('until', '2027-07-20')->call('save')->assertHasErrors('until')->assertSee('more than 200 sessions');
        $this->assertSame(0, Session::count());
        $form()->set('until', '2027-07-19')->call('save')->assertHasNoErrors();
        $this->assertSame(200, Session::count());

        // From a Friday to a Sunday there is no Monday.
        $form()->set('days', ['1'])->set('until', '2027-01-03')->call('save')->assertHasErrors('until');
        $form()->set('days', [])->set('until', '2027-01-30')->call('save')->assertHasErrors('days');
        $form()->set('days', ['8'])->set('until', '2027-01-30')->call('save')->assertHasErrors('days.0');
        $form()->set('starts_at', 'soon')->call('save')->assertHasErrors('starts_at');
    }

    public function test_a_session_is_changed_and_deleted(): void
    {
        [$teacher, $student] = [$this->person('teacher'), $this->person()];
        $activity = $this->activity(['graded' => true]);
        [$first, $second] = [$this->meeting($activity), $this->meeting($activity, '2026-10-06 10:00:00')];
        $foreign = $this->meeting($this->activity());
        $this->mark($first, $student, Status::Present);
        $this->mark($second, $student, Status::Absent);
        $this->assertSame(50.0, $this->grade($activity, $student));

        $this->open($activity, $teacher)->call('edit', $second->id)->assertSet('starts_at', '2026-10-06T10:00')
            ->set('starts_at', '2026-10-07T10:00')->call('save')->assertHasErrors('starts_at')
            ->set('starts_at', '2026-10-06T11:30')->set('minutes', 45)->call('save')->assertHasNoErrors()->assertSee('45 minutes');
        $this->assertSame('2026-10-06 11:30:00', $second->fresh()->starts_at->toDateTimeString());

        $page = $this->open($activity, $teacher)->assertSee('Delete this session and the mark of 1 student?');
        $page->call('delete', $second->id, 0);
        $this->assertNotNull($second->fresh(), 'a mark the teacher was not told about');
        $page->call('delete', $second->id, 1);
        $this->assertNull($second->fresh());
        $this->assertSame([1, 100.0], [Mark::count(), $this->grade($activity, $student)]);

        $page->call('delete', $first->id, 1);
        $this->assertNull($this->grade($activity, $student), 'without a mark there is no grade');

        $this->open($activity, $teacher)->call('delete', $foreign->id, 0)->assertNotFound();
        $this->open($activity, $teacher)->call('edit', $foreign->id)->assertNotFound();
        $this->assertNotNull($foreign->fresh());
    }

    public function test_the_percentage_counts_every_mark_but_excused(): void
    {
        $student = $this->person();
        $activity = $this->activity(['graded' => true]);
        $sheet = Sheet::of($activity);
        $this->assertSame([null, null, 100.0, 50.0, 0.0, 50.0, 66.67], [
            $sheet->percent([]), $sheet->percent(['excused' => 3]), $sheet->percent(['present' => 4, 'excused' => 1]),
            $sheet->percent(['late' => 2]), $sheet->percent(['absent' => 1]), $sheet->percent(['present' => 1, 'late' => 1, 'absent' => 1]),
            $sheet->percent(['present' => 2, 'absent' => 1]),
        ]);

        $this->open($activity, $student)->assertSee('You have no marks yet');
        $session = $this->meeting($activity);
        $this->mark($session, $student, Status::Excused);
        $this->open($activity, $student)->assertSee('No percentage yet')->assertSee('Excused does not count in the percentage.');
        $this->assertNull($this->grade($activity, $student));

        // The grade follows every change of the mark, also back to nothing.
        foreach ([[Status::Present, 100.0], [Status::Late, 50.0], [Status::Absent, 0.0], [Status::Excused, null]] as [$status, $grade]) {
            $this->mark($session, $student, $status);
            $this->assertSame($grade, $this->grade($activity, $student));
        }

        $this->assertSame(1, Mark::count());
    }

    public function test_a_grade_changed_by_hand_stays_and_a_column_of_text_is_left_alone(): void
    {
        [$teacher, $student] = [$this->person('teacher'), $this->person()];
        $activity = $this->activity(['graded' => true]);
        $session = $this->meeting($activity);
        $this->mark($session, $student, Status::Present);
        GradeBook::record($activity->gradeItem, $student, 80, marker: $teacher, source: 'gradebook');
        $this->mark($session, $student, Status::Absent);
        $this->assertSame(80.0, $this->grade($activity, $student));

        DB::table('grade_items')->update(['type' => 'none']);
        $this->mark($session, $student, Status::Late);
        $this->assertSame(Status::Late, Mark::sole()->status, 'marking goes on');
    }

    public function test_a_student_marks_themselves_with_a_code(): void
    {
        [$teacher, $student] = [$this->person('teacher'), $this->person()];
        $activity = $this->activity(['graded' => true]);
        $session = $this->meeting($activity);
        $this->open($activity, $student)->assertDontSee('I am here');

        $page = $this->register($session, $teacher)->set('minutes', 0)->call('openCode')->assertHasErrors('minutes')->set('minutes', 10)->call('openCode')->assertHasNoErrors();
        $code = $session->fresh()->code;
        $this->assertMatchesRegularExpression('/^[A-HJ-NP-Z2-9]{6}$/', $code);
        $page->assertSee($code)->assertSee('Stop the code');
        // A colleague who also asks for a code gets the one that students are typing.
        Attendance::openCode($session->fresh(), 5, $this->person('assistant'));
        $this->assertSame($code, $session->fresh()->code);

        $this->open($activity, $teacher)->assertSee('Code works now')->assertDontSee('I am here')->assertDontSee($code);
        $this->open($activity, $student)->assertSee('I am here')->assertDontSee($code)
            ->call('checkIn')->assertHasErrors('code')
            ->set('code', 'WRONG1')->call('checkIn')->assertHasErrors('code')
            ->set('code', ' '.strtolower(substr($code, 0, 3)).' '.substr($code, 3))->call('checkIn')->assertHasNoErrors()
            ->assertJs('$wire.$parent?.$refresh()')->assertDontSee('I am here')->assertSee('100.00%');
        $mark = Mark::sole();
        $this->assertSame([Status::Present, true, null], [$mark->status, $mark->by_code, $mark->marked_by]);
        $this->assertSame(100.0, $this->grade($activity, $student));
        $this->register($session, $teacher)->assertSee('Marked by the student with the code');

        // Too late.
        $late = $this->person();
        $this->travel(11)->minutes();
        $this->open($activity, $late)->assertDontSee('I am here')->set('code', $code)->call('checkIn')->assertHasErrors('code');
        $this->assertSame(1, Mark::count());

        // Stopped by hand.
        $this->register($session, $teacher)->call('openCode')->call('closeCode')->assertDontSee('Stop the code');
        $this->assertSame([null, null], [$session->fresh()->code, $session->fresh()->code_until]);
    }

    public function test_a_code_never_changes_what_a_teacher_marked(): void
    {
        [$teacher, $student] = [$this->person('teacher'), $this->person()];
        $activity = $this->activity();
        $session = $this->meeting($activity);
        $page = $this->open($activity, $student);
        $this->mark($session, $student, Status::Late, $teacher);
        Attendance::openCode($session, 10, $teacher);

        $this->actingAs($student->fresh());
        $page->set('code', $session->fresh()->code)->call('checkIn')->assertHasNoErrors();

        $this->assertSame([Status::Late, false, $teacher->id], [Mark::sole()->status, Mark::sole()->by_code, Mark::sole()->marked_by]);
    }

    public function test_a_code_is_only_for_the_group_of_the_session(): void
    {
        [$anna, $bert] = [$this->person(), $this->person()];
        $activity = $this->activity();
        $session = $this->meeting($activity, group: $this->group('Red', [$anna]));
        Attendance::openCode($session, 10, $this->person('teacher'));
        $code = $session->fresh()->code;

        $this->open($activity, $bert)->assertSee('No sessions yet')->assertDontSee('I am here')->set('code', $code)->call('checkIn')->assertHasErrors('code');
        $this->open($activity, $anna)->assertSee('Red')->set('code', $code)->call('checkIn')->assertHasNoErrors();
        $this->assertSame([$anna->id], Mark::pluck('user_id')->all());

        // Nor with the code of another activity.
        $other = $this->meeting($this->activity());
        Attendance::openCode($other, 10, $this->person('teacher'));
        $this->open($activity, $bert)->set('code', $other->fresh()->code)->call('checkIn')->assertHasErrors('code');
    }

    public function test_a_code_cannot_be_guessed(): void
    {
        [$student, $other] = [$this->person(), $this->person()];
        $activity = $this->activity();
        $session = $this->meeting($activity);
        Attendance::openCode($session, 30, $this->person('teacher'));
        $code = $session->fresh()->code;

        foreach (range(1, 10) as $try) {
            $this->assertThrows(fn () => Attendance::checkIn($activity, $student, 'WRONG1'), ValidationException::class, 'This code is wrong');
        }

        $this->open($activity, $student)->set('code', $code)->call('checkIn')->assertHasErrors('code')->assertSee('Too many tries');
        $this->open($activity, $other)->set('code', $code)->call('checkIn')->assertHasNoErrors();
        $this->travel(11)->minutes();
        $this->open($activity, $student)->set('code', $code)->call('checkIn')->assertHasNoErrors();
        $this->assertSame(2, Mark::count());
    }

    public function test_a_teacher_in_the_role_of_a_student_leaves_no_mark(): void
    {
        $teacher = $this->person('teacher');
        $activity = $this->activity();
        $session = $this->meeting($activity);
        Attendance::openCode($session, 10, $teacher);
        $this->actingAs($teacher);
        session(["role_switch.{$this->course->id}" => 'student']);

        Livewire::test(View::class, ['activity' => $activity])->assertDontSee('I am here')->set('code', $session->fresh()->code)->call('checkIn')->assertForbidden();
        $this->get(route('attendance.register', $session))->assertForbidden();
        $this->assertSame(0, Mark::count());
    }

    public function test_who_may_open_which_page(): void
    {
        $activity = $this->activity();
        $session = $this->meeting($activity);
        $pages = [route('activities.show', $activity), route('attendance.register', $session), route('attendance.report', $activity)];

        foreach ($pages as $page) {
            $this->get($page)->assertRedirect(route('login'));
        }

        foreach ([
            'student' => [200, 403, 403], 'stranger' => [404, 404, 404], 'teacher elsewhere' => [404, 404, 404],
            'assistant' => [200, 200, 200], 'teacher' => [200, 200, 200], 'admin' => [200, 200, 200],
        ] as $role => $expected) {
            $this->actingAs($this->person($role));
            $this->assertSame($expected, array_map(fn (string $page) => $this->get($page)->status(), $pages), $role);
        }

        $this->get(route('attendance.register', 999999))->assertNotFound();
        $this->get(route('attendance.report', Activity::factory()->for($this->section)->create()))->assertNotFound();

        // An activity in the bin has no register any more.
        $activity->delete();
        $this->get($pages[1])->assertNotFound();
    }

    public function test_who_may_do_what(): void
    {
        $student = $this->person();
        $activity = $this->activity();
        $session = $this->meeting($activity);

        foreach (['student', 'assistant'] as $role) {
            foreach ([['edit'], ['edit', $session->id], ['save'], ['delete', $session->id, 0]] as $call) {
                $this->open($activity, $this->person($role))->assertDontSee('Add sessions')->call(...$call)->assertForbidden();
            }
        }

        // Somebody who was staff when the page opened, and is a student now.
        foreach ([['mark', $student->id, 'present'], ['markRest', 'present'], ['saveNote', $student->id], ['openCode'], ['closeCode']] as $call) {
            $page = $this->register($session, $former = $this->person('assistant'));
            $former->enrolments()->update(['role' => 'student']);
            $this->actingAs($former->fresh());
            $page->call(...$call)->assertForbidden();
        }

        $page = $this->report($activity, $former = $this->person('assistant'));
        $former->enrolments()->update(['role' => 'student']);
        $this->actingAs($former->fresh());
        $page->call('download', 'csv')->assertForbidden();

        foreach (['teacher', 'admin'] as $role) {
            $this->open($activity, $this->person($role))->assertSee('Add sessions')->set('code', 'ABCDEF')->call('checkIn')->assertForbidden();
        }

        $this->assertSame([1, 0], [Session::count(), Mark::count()]);
    }

    public function test_what_the_browser_sends_is_looked_up_again(): void
    {
        $student = $this->person();
        $session = $this->meeting($this->activity());
        $page = fn () => $this->register($session, $this->person('assistant'));

        $page()->call('mark', $student->id, 'sleeping')->assertStatus(422);
        $page()->call('markRest', 'sleeping')->assertStatus(422);
        $page()->call('mark', $this->person('stranger')->id, 'present')->assertNotFound();
        $page()->call('mark', $this->person('teacher')->id, 'present')->assertNotFound();
        $page()->call('saveNote', $student->id)->assertNotFound();
        $this->assertThrows(fn () => $page()->set('session', $session->id));
        $this->assertSame(0, Mark::count());

        $page()->call('mark', $student->id, 'present')->set("notes.{$student->id}", str_repeat('x', 301))->call('saveNote', $student->id)->assertHasErrors("notes.{$student->id}");
        $this->assertNull(Mark::sole()->note);
    }

    public function test_an_assistant_with_separate_groups_sees_only_their_own(): void
    {
        [$anna, $bert, $assistant] = [$this->person(values: ['name' => 'Anna']), $this->person(values: ['name' => 'Bert']), $this->person('assistant')];
        [$red, $blue] = [$this->group('Red', [$anna, $assistant]), $this->group('Blue', [$bert])];
        $activity = $this->activity(values: ['group_mode' => 'separate']);
        [$ours, $theirs, $all] = [$this->meeting($activity, group: $red), $this->meeting($activity, group: $blue), $this->meeting($activity)];

        $this->actingAs($assistant)->get(route('attendance.register', $ours))->assertOk();
        $this->get(route('attendance.register', $theirs))->assertNotFound();
        $this->open($activity, $assistant)->assertSee('Red')->assertDontSee('Blue');

        $page = $this->register($all, $assistant)->assertSee('Anna')->assertDontSee('Bert')->call('markRest', 'present');
        $this->assertSame([$anna->id], Mark::pluck('user_id')->all());
        $page->call('mark', $bert->id, 'present')->assertNotFound();
        $this->report($activity, $assistant)->assertSee('Anna')->assertDontSee('Bert')->assertDontSee('Blue');

        // Moved to the other group while the page was open.
        $page = $this->register($ours, $assistant);
        DB::table('group_members')->where('user_id', $assistant->id)->update(['group_id' => $blue->id]);
        $this->actingAs($assistant->fresh());
        $page->call('markRest', 'present')->assertNotFound();
        $this->assertSame(1, Mark::count());

        $this->actingAs($this->person('teacher'))->get(route('attendance.register', $theirs))->assertOk()->assertSee('Bert')->assertDontSee('Anna');
    }

    public function test_a_session_for_a_group_and_the_group_menu(): void
    {
        [$teacher, $anna, $bert] = [$this->person('teacher'), $this->person(values: ['name' => 'Anna']), $this->person(values: ['name' => 'Bert'])];
        $red = $this->group('Red', [$anna]);
        $activity = $this->activity(values: ['group_mode' => 'visible']);
        $elsewhere = Group::factory()->create();

        $this->open($activity, $teacher)->call('edit')->set('group_id', (string) $elsewhere->id)->call('save')->assertHasErrors('group_id')
            ->set('group_id', (string) $red->id)->call('save')->assertHasNoErrors();
        $session = Session::sole();
        $this->assertSame($red->id, $session->group_id);
        $this->register($session, $teacher)->assertSee('Anna')->assertDontSee('Bert');

        // The past stays: a mark of somebody who left the group is still in the register and in the student's own list.
        $this->mark($session, $anna, Status::Late, $teacher);
        DB::table('group_members')->where('user_id', $anna->id)->delete();
        $this->register($session, $teacher)->assertSee('Anna');
        $this->open($activity, $anna)->assertSee('Red')->assertSee('50.00%');
        $this->open($activity, $bert)->assertDontSee('Red');

        $this->assertFalse(Groups::delete($red), 'a group with sessions is kept');

        $blue = $this->group('Blue', [$bert]);
        $this->register($this->meeting($activity), $teacher)->assertSee('Anna')
            ->set('group', (string) $blue->id)->assertSee('Bert')->assertDontSee('Anna')->call('markRest', 'absent');
        $this->assertSame([$bert->id], Mark::where('status', 'absent')->pluck('user_id')->all());
        $this->report($activity, $teacher)->set('group', (string) $blue->id)->assertSee('Bert')->assertDontSee('Anna');
    }

    public function test_two_people_take_the_register_at_the_same_time(): void
    {
        [$one, $two, $student, $other] = [$this->person('teacher'), $this->person('assistant'), $this->person(), $this->person()];
        $activity = $this->activity(['graded' => true]);
        $session = $this->meeting($activity);
        [$first, $second] = [$this->register($session, $one), $this->register($session, $two)];

        $this->actingAs($one);
        $first->call('mark', $student->id, 'late');
        // The second page still shows nobody marked, and its "rest" leaves the new mark alone.
        $this->actingAs($two);
        $second->call('markRest', 'present')->assertSet("marks.{$student->id}", 'late')->assertSet("marks.{$other->id}", 'present');
        $second->call('mark', $student->id, 'excused');

        $this->assertSame([[Status::Excused, $two->id], [Status::Present, $two->id]], Mark::orderBy('user_id')->get()->map(fn (Mark $mark) => [$mark->status, $mark->marked_by])->all());
        $this->assertSame([$one->id, null, 100.0], [$session->fresh()->taken_by, $this->grade($activity, $student), $this->grade($activity, $other)]);
        $this->assertSame([[$student->id], [$other->id], [$student->id]], AuditEvent::where('name', 'attendance.marked')->orderBy('id')->get()->map(fn (AuditEvent $event) => $event->data['people'])->all());
    }

    public function test_two_quick_choices_do_not_undo_each_other_on_the_screen(): void
    {
        [$teacher, $anna, $bert] = [$this->person('teacher'), $this->person(), $this->person()];
        $page = $this->register($this->meeting($this->activity()), $teacher);

        // The browser sends every choice it has with the first call.
        $page->set("marks.{$bert->id}", 'late')->assertSet("marks.{$bert->id}", 'late')->call('mark', $anna->id, 'present');
        $this->assertSame([$anna->id], Mark::pluck('user_id')->all());
        $page->call('mark', $bert->id, 'late')->assertSet("marks.{$bert->id}", 'late')->assertSet("marks.{$anna->id}", 'present');
        $this->assertSame(2, Mark::count());
    }

    public function test_the_report_can_be_downloaded(): void
    {
        [$teacher, $anna] = [$this->person('teacher'), $this->person(values: ['name' => 'Anna', 'email' => 'anna@example.test'])];
        $this->person(values: ['name' => '=Bert', 'email' => 'bert@example.test']);
        $activity = $this->activity();
        $this->mark($this->meeting($activity), $anna, Status::Late, $teacher);
        $this->meeting($activity, '2026-10-06 10:00:00', $this->group('Red'));
        $this->meeting($activity, '2026-12-01 10:00:00');

        $this->report($activity, $teacher)->call('download', 'pdf')->assertStatus(422);
        $page = $this->report($activity, $teacher)->call('download', 'csv')->assertFileDownloaded('biology-class-attendance.csv');
        $lines = explode("\n", trim(base64_decode($page->effects['download']['content'])));

        $this->assertCount(3, $lines);
        $this->assertStringContainsString('(Red)', $lines[0]);
        $this->assertStringNotContainsString('Dec', $lines[0], 'a session that did not begin yet');
        $this->assertStringContainsString("'=Bert,bert@example.test,,,", $lines[1]);
        $this->assertStringContainsString('Anna,anna@example.test,50,,Late', $lines[2]);
        $this->assertSame(1, AuditEvent::where('name', 'attendance.report.downloaded')->count());
    }

    public function test_empty_pages_open(): void
    {
        // As after "Remove with data": the activity came back and its rows did not.
        $activity = Activity::factory()->for($this->section)->create(['type' => 'attendance']);

        foreach (['student', 'assistant', 'teacher', 'admin'] as $role) {
            $this->actingAs($this->person($role))->get(route('activities.show', $activity))->assertOk()->assertSee('No sessions yet');
            $role === 'student' || $this->get(route('attendance.report', $activity))->assertOk()->assertSee('Nothing to report yet');
        }

        $this->actingAs($this->person('teacher'))->get(route('activities.edit', $activity))->assertOk();

        // A session, but nobody in the course.
        DB::table('enrolments')->where('role', 'student')->delete();
        $this->get(route('attendance.register', $this->meeting($activity)))->assertOk()->assertSee('No students here');
        $this->get(route('attendance.report', $activity))->assertOk()->assertSee('No students here');
    }

    public function test_a_big_course_needs_no_query_for_each_person_or_session(): void
    {
        $activity = $this->activity(['graded' => true]);
        [$teacher, $student] = [$this->person('teacher'), $this->person()];
        $session = $this->meeting($activity);
        $this->mark($session, $student, Status::Present, $teacher);
        $this->meeting($activity, '2026-08-01 10:00:00', $this->group('Red'));
        $this->mark($this->meeting($activity, '2026-08-02 10:00:00'), $student, Status::Present, $teacher);
        $count = function () use ($activity, $session, $teacher, $student): array {
            $queries = [];

            foreach ([fn () => $this->open($activity, $teacher), fn () => $this->open($activity, $student), fn () => $this->register($session, $teacher), fn () => $this->report($activity, $teacher)] as $page) {
                DB::flushQueryLog();
                DB::enableQueryLog();
                $page()->assertOk();
                $queries[] = count(DB::getQueryLog());
            }

            return $queries;
        };
        $count(); // the first time reads settings that are kept
        $few = $count();

        foreach (range(1, 8) as $day) {
            $this->meeting($activity, "2026-09-0{$day} 10:00:00");
        }

        array_map(fn () => $this->person(), range(1, 20));

        foreach (Session::whereNull('group_id')->get() as $one) {
            Attendance::mark($one, Attendance::students($one, $teacher), Status::Present, $teacher, rest: true);
        }

        $this->assertSame(10 * 21, Mark::count());
        $this->assertSame($few, $count());
    }

    public function test_long_lists_have_pages(): void
    {
        [$teacher, $activity] = [$this->person('teacher'), $this->activity()];
        array_map(fn (int $n) => $this->person(values: ['name' => sprintf('Student %02d', $n)]), range(1, 51));

        foreach (range(1, 11) as $day) {
            Session::create(['activity_id' => $activity->id, 'starts_at' => sprintf('2026-11-%02d 10:00:00', $day), 'minutes' => 60, 'note' => sprintf('Lesson %02d', $day)]);
        }

        $this->open($activity, $teacher)->assertSee('Lesson 10')->assertDontSee('Lesson 11')->call('setPage', 2, 'later')->assertSee('Lesson 11')->assertDontSee('Lesson 10');
        $session = Session::first();
        $this->register($session, $teacher)->assertSee('Student 50')->assertDontSee('Student 51')->call('markRest', 'present')
            ->call('setPage', 2)->assertSee('Student 51')->assertDontSee('Student 50');
        $this->assertSame(51, Mark::count());
        $this->report($activity, $teacher)->assertSee('Student 50')->assertDontSee('Student 51');
    }

    public function test_own_data_and_erasing(): void
    {
        [$teacher, $anna, $bert] = [$this->person('teacher'), $this->person(), $this->person()];
        $activity = $this->activity();
        $session = $this->meeting($activity);
        $this->mark($session, $anna, Status::Late, $teacher);
        $this->mark($session, $bert, Status::Absent, $teacher);
        Mark::where('user_id', $anna->id)->update(['note' => 'Missed the bus']);
        Mark::where('user_id', $bert->id)->update(['note' => 'Has the flu']);

        $activity->delete();
        $data = ExportPersonalData::data($anna)['attendance'];
        $activity->restore();
        $this->assertSame([[$this->course->title, 'Biology class', 'late', 'Missed the bus']], array_map(fn (array $row) => [$row['course'], $row['activity'], $row['mark'], $row['note']], $data));
        $this->assertStringContainsString('2026-10-07', json_encode($data));
        $this->assertSame([], ExportPersonalData::data($teacher)['attendance']);

        Accounts::erase($anna);
        $this->assertSame([[$anna->id, Status::Late, null], [$bert->id, Status::Absent, 'Has the flu']], Mark::orderBy('user_id')->get()->map(fn (Mark $mark) => [$mark->user_id, $mark->status, $mark->note])->all());

        Accounts::erase($teacher);
        $this->assertSame([$teacher->id, $teacher->id], [$session->fresh()->taken_by, Mark::first()->marked_by]);
        $this->report($activity, $this->person('teacher'))->assertOk();
    }

    public function test_a_backup_brings_the_register_back(): void
    {
        Storage::fake('local');
        [$teacher, $student, $admin] = [$this->person('teacher'), $this->person(), $this->person('admin')];
        $activity = $this->activity(['points_present' => '5', 'points_late' => '2', 'graded' => true]);
        $session = $this->meeting($activity, group: $this->group('Red', [$student]));
        $this->mark($session, $student, Status::Late, $teacher);
        Mark::query()->update(['note' => 'Missed the bus']);
        $this->actingAs($admin);

        foreach ([false, true] as $people) {
            $path = tempnam(sys_get_temp_dir(), 'attendance');

            try {
                Writer::write($this->course, $path, $people, files: true);
                $archive = Archive::open($path);
                [$course, $notes] = Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => 'COPY'.(int) $people, 'category_id' => Category::factory()->create()->id], $people);
                $archive->close();
            } finally {
                unlink($path);
            }

            $copy = Activity::where('course_id', $course->id)->sole();
            $sheet = Sheet::of($copy);
            $this->assertSame([], $notes['check']);
            $this->assertSame(['5.00', '2.00', true], [$sheet->points_present, $sheet->points_late, $sheet->graded]);
            $this->assertNotNull($copy->gradeItem);
            $this->get(route('attendance.report', $copy))->assertOk();

            if (! $people) {
                $this->assertSame(1, Session::count(), 'the dates belong to the old group');

                continue;
            }

            $new = Session::where('activity_id', $copy->id)->sole();
            $this->assertSame([$course->id, $teacher->id], [$new->group->course_id, $new->taken_by]);
            $this->assertEquals($session->fresh()->only('starts_at', 'minutes', 'taken_at'), $new->only('starts_at', 'minutes', 'taken_at'));
            $this->assertSame([[$student->id, Status::Late, 'Missed the bus', $teacher->id]], $new->marks->map(fn (Mark $mark) => [$mark->user_id, $mark->status, $mark->note, $mark->marked_by])->all());
        }
    }

    public function test_a_copy_has_the_settings_and_no_sessions(): void
    {
        $activity = $this->activity(['points_late' => '1.5', 'graded' => true, 'pass_points' => '70']);
        $this->mark($this->meeting($activity), $this->person(), Status::Present);

        foreach ([null, Section::factory()->for(Course::factory()->create())->create()] as $into) {
            $copy = Outline::duplicate($activity, $into);
            $sheet = Sheet::of($copy);
            $this->assertSame(['1.50', true, 70.0], [$sheet->points_late, $sheet->graded, (float) $copy->gradeItem()->sole()->pass_points]);
            $this->assertSame(0, Session::where('activity_id', $copy->id)->count());
            $this->actingAs($this->person('admin'))->get(route('activities.show', $copy))->assertOk()->assertSee('No sessions yet');
        }

        $this->assertSame([1, 1], [Session::count(), Mark::count()]);
    }

    public function test_the_course_can_be_reset(): void
    {
        $activity = $this->activity(['graded' => true]);
        $student = $this->person();
        $this->mark($this->meeting($activity), $student, Status::Present);
        $this->assertSame([$student->id], app(AttendanceType::class)->submitters($activity));
        $this->assertTrue(Outline::hasWork($activity));

        ResetCourse::run($this->course, ['types' => ['attendance'], 'completion' => true, 'grades' => true]);

        $this->assertSame([0, 0, 0, 1], [Session::count(), Mark::count(), Grade::count(), Sheet::count()]);
        $this->assertSame([], app(AttendanceType::class)->submitters($activity));
    }

    public function test_people_of_other_courses_can_do_nothing_with_a_page_they_were_never_shown(): void
    {
        $activity = $this->activity();
        $session = $this->meeting($activity);

        foreach (['stranger', 'teacher elsewhere'] as $role) {
            $person = $this->person($role);
            Livewire::actingAs($person)->test(View::class, ['activity' => $activity])->assertNotFound();
            Livewire::actingAs($person)->test(Register::class, ['session' => $session])->assertNotFound();
            Livewire::actingAs($person)->test(Report::class, ['activity' => $activity])->assertNotFound();
        }

        $this->assertSame([1, 0], [Session::count(), Mark::count()]);
    }

    public function test_an_assistant_with_separate_groups_gets_no_numbers_of_other_groups(): void
    {
        [$anna, $bert, $assistant] = [$this->person(values: ['name' => 'Anna']), $this->person(values: ['name' => 'Bert']), $this->person('assistant')];
        [$red, $blue] = [$this->group('Red', [$anna, $assistant]), $this->group('Blue', [$bert])];
        $activity = $this->activity(values: ['group_mode' => 'separate']);
        $all = $this->meeting($activity);
        $teacher = $this->person('teacher');
        $this->mark($all, $anna, Status::Present, $teacher);
        $this->mark($all, $bert, Status::Absent, $teacher);
        $this->meeting($activity, '2026-10-06 10:00:00', $blue);
        $page = $this->report($activity, $assistant)->call('download', 'csv');
        $csv = base64_decode($page->effects['download']['content']);
        $this->assertStringContainsString('Anna', $csv);
        $this->assertStringNotContainsString('Bert', $csv);
        $this->assertStringNotContainsString('Blue', $csv);
        $this->open($activity, $assistant)->assertSee('1 student marked')->assertDontSee('2 students marked');
        $this->open($activity, $teacher)->assertSee('2 students marked');
    }
}
