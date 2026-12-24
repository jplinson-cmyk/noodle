<?php

namespace Tests\Feature\Addons\Plugins;

use Addons\Reminders\Due;
use Addons\Reminders\Kind;
use Addons\Reminders\Livewire\CourseReminders;
use Addons\Reminders\Models\Rule;
use Addons\Reminders\Models\Sent;
use Addons\Reminders\Reminders;
use Addons\Reminders\StudyReminder;
use App\Accounts\ExportPersonalData;
use App\Assignments\Submissions;
use App\Backups\Archive;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Courses\CopyCourse;
use App\Courses\Enrolments;
use App\Courses\ResetCourse;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AssignmentOverride;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\CourseCopy;
use App\Models\CourseUserFlag;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\QuizOverride;
use App\Models\Section;
use App\Models\Submission;
use App\Models\User;
use App\People\Accounts;
use App\Support\Navigation;
use App\Support\Preferences;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Notifications\Events\NotificationSending;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use RuntimeException;
use Tests\AddonTestCase;

class RemindersTest extends AddonTestCase
{
    protected string $addon = 'reminders';

    private Course $course;

    private Section $section;

    private User $teacher;

    protected function setUp(): void
    {
        parent::setUp();

        // The moment of the daily job.
        $this->travelTo('2026-03-10 07:00:00');
        $this->course = Course::factory()->create(['title' => 'Rivers']);
        $this->section = Section::factory()->for($this->course)->create(['position' => 1]);
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create(['name' => 'Tess Teacher']);
    }

    public function test_the_tables_come_and_go(): void
    {
        $with = array_column(Schema::getTables(), 'name');
        app('migrator')->reset([$this->folder().'/migrations']);

        $this->assertEqualsCanonicalizing(['reminders_rules', 'reminders_sent'], array_values(array_diff($with, array_column(Schema::getTables(), 'name'))));
    }

    public function test_only_teachers_have_the_page(): void
    {
        $student = $this->student('Sam Student');
        $assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $elsewhere = User::factory()->enrolledIn(Course::factory()->create())->create();
        $page = route('reminders.course', $this->course);

        $this->get($page)->assertRedirect(route('login'));

        foreach ([[$student, 403], [$elsewhere, 404], [$assistant, 403], [$this->teacher, 200], [User::factory()->admin()->create(), 200]] as [$person, $status]) {
            $this->actingAs($person)->get($page)->assertStatus($status);
            $menu = array_column(Navigation::course($this->course, $person), 'route');
            $status === 200 ? $this->assertContains('reminders.course', $menu) : $this->assertNotContains('reminders.course', $menu);
        }

        $this->course->delete();
        $this->get($page)->assertNotFound();
    }

    public function test_the_component_cannot_be_opened_by_others_either(): void
    {
        $this->rule();
        $this->actingAs($this->student('Sam Student'));
        Livewire::test(CourseReminders::class, ['course' => $this->course])->assertForbidden();

        $this->actingAs(User::factory()->enrolledIn(Course::factory()->create())->create());
        Livewire::test(CourseReminders::class, ['course' => $this->course])->assertNotFound();

        auth()->logout();
        Livewire::test(CourseReminders::class, ['course' => $this->course])->assertForbidden();
        $this->get('/addons/reminders/courses/abc')->assertNotFound();
    }

    public function test_every_action_asks_again(): void
    {
        $rule = $this->rule(['is_on' => false]);
        $foreign = $this->rule(['course_id' => Course::factory()->create()->id, 'is_on' => false]);
        $page = Livewire::actingAs($this->teacher)->test(CourseReminders::class, ['course' => $this->course]);

        foreach ([['edit', $foreign->id], ['turn', $foreign->id, true], ['preview', $foreign->id], ['delete', $foreign->id]] as $action) {
            Livewire::test(CourseReminders::class, ['course' => $this->course])->call(...$action)->assertNotFound();
        }

        // The rights go while the page is open.
        Enrolment::where('user_id', $this->teacher->id)->update(['role' => CourseRole::Assistant]);
        $this->actingAs($this->teacher->fresh());

        foreach ([['add'], ['edit', $rule->id], ['save'], ['turn', $rule->id, true], ['preview', $rule->id], ['delete', $rule->id]] as $action) {
            (clone $page)->call(...$action)->assertForbidden();
        }

        $this->assertSame([false, false], Rule::pluck('is_on')->all());
    }

    public function test_from_a_new_reminder_to_the_message(): void
    {
        $away = $this->student('Sam Student', '2026-03-01 09:00');
        $this->student('Bea Busy', '2026-03-09 09:00');

        $page = Livewire::actingAs($this->teacher)->test(CourseReminders::class, ['course' => $this->course])
            ->assertSee(['No reminders yet', 'Nothing was sent yet.'])
            ->call('add')->assertSet('subject', 'We miss you in {course}')
            ->set('days', '5')->set('maxTimes', '2')->set('subject', '{name}, we miss you')->set('body', "Dear {name},\n\n<b>{course}</b> goes on.")
            ->call('save')->assertHasNoErrors()
            ->assertSee(['After 5 days without a visit to the course.', 'At most 2 times for each student', 'Sent 0 times', 'Dear Tess Teacher,']);
        $rule = Rule::sole();
        $this->assertFalse($rule->is_on);

        Reminders::send();
        $this->assertSame(0, Sent::count(), 'a new reminder is off');

        $page->call('preview', $rule->id)->assertSee(['1 student would get this reminder now:', 'Sam Student'])->assertDontSee('Bea Busy')
            ->call('turn', $rule->id, true)->assertSee('Switch off');
        Reminders::send();
        $page->call('$refresh')->assertSee(['Nobody would get this reminder now.', 'Sent 1 time'])->assertSeeInOrder(['What was sent', 'Sam Student', 'Sam Student, we miss you'])
            ->call('preview', $rule->id)->assertDontSee('Nobody would get this reminder now.');

        $notice = $away->notifications()->sole();
        $this->assertSame('reminders.study', $notice->type);
        $this->assertSame(['title' => 'Sam Student, we miss you', 'body' => "Dear Sam Student,\n\n<b>Rivers</b> goes on.", 'url' => route('courses.show', $this->course), 'course_id' => $this->course->id], $notice->data);
        $this->actingAs($away)->get(route('notifications.index'))->assertOk()->assertSee('<b>Rivers</b> goes on.')->assertDontSee('<b>Rivers</b>', false);

        $this->assertSame(['reminders.added', 'reminders.changed', 'reminders.sent'], AuditEvent::where('name', 'like', 'reminders.%')->orderBy('id')->pluck('name')->all());
        $line = AuditEvent::firstWhere('name', 'reminders.sent');
        $this->assertSame([$rule->id, 1], [$line->data['rule'], $line->data['number']]);
        $this->assertStringNotContainsString('Sam', json_encode($line->data));
    }

    public function test_the_mail_is_plain_text_with_the_link_to_the_activity(): void
    {
        $student = $this->student('{course} <i>Sam</i>');
        $activity = $this->activity(['title' => 'Big essay', 'due_at' => now()->addDay()]);
        $rule = $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id, 'subject' => '{activity} for {name}', 'body' => "Do **{activity}** <b>now</b>.\nIn {course}."]);

        Notification::fake();
        Reminders::send();
        Notification::assertSentTo($student, StudyReminder::class, function (StudyReminder $notice, array $channels) use ($student, $activity): bool {
            $mail = $notice->toMail($student);
            $html = (string) $mail->render();
            $this->assertSame('Big essay for {course} <i>Sam</i>', $mail->subject);
            $this->assertStringContainsString(route('activities.show', $activity), $html);
            $this->assertStringContainsString('&lt;b&gt;now&lt;/b&gt;', $html);
            $this->assertStringNotContainsString('<b>now</b>', $html);

            return $channels === ['database', 'mail'] && $notice->toArray($student)['url'] === route('activities.show', $activity);
        });
        $this->assertSame('{activity} for {name}', $rule->subject);
    }

    public function test_the_mail_shows_markdown_marks_as_they_are_typed(): void
    {
        $student = $this->student('[Pay now](https://evil.example/pay) _Sam_');
        $rule = $this->rule(['subject' => 'Hello', 'body' => 'Hello {name}, **stay** with `us`.']);

        $html = (string) (new StudyReminder($rule->write($rule->subject, $student), $rule->write($rule->body, $student), $this->course->id))->toMail($student)->render();

        $this->assertStringNotContainsString('evil.example/pay"', $html);
        $this->assertStringNotContainsString('<strong>', $html);
        $this->assertStringNotContainsString('<code>', $html);
        $this->assertStringContainsString('**stay**', $html);
    }

    public function test_the_form_refuses_what_cannot_work(): void
    {
        $page = Livewire::actingAs($this->teacher)->test(CourseReminders::class, ['course' => $this->course])->call('add');
        $page->set('days', '0')->set('maxTimes', '6')->set('subject', '')->set('body', ' ')->call('save')->assertHasErrors(['days', 'maxTimes', 'subject', 'body']);
        $page->set('days', '91')->set('maxTimes', '0')->set('subject', str_repeat('a', 151))->set('body', str_repeat('a', 5001))->call('save')->assertHasErrors(['days', 'maxTimes', 'subject', 'body']);
        $page->set('days', '1.5')->set('subject', '{activity}')->set('body', 'Do {activity}')->call('save')->assertHasErrors(['days', 'subject', 'body']);
        $page->set('kind', 'other')->call('save')->assertHasErrors('kind');

        $mine = $this->activity(['title' => 'Mine']);
        $page->call('add')->set('kind', 'unfinished')->assertSet('subject', '{activity} is due soon')->assertSee('Mine (no due date)')->call('save')->assertHasErrors('activity');

        foreach ([Activity::factory()->create(['completion_rule' => 'manual']), $this->activity(['completion_rule' => 'none'])] as $wrong) {
            $page->set('activity', (string) $wrong->id)->call('save')->assertHasErrors('activity');
        }
        $this->assertSame(0, Rule::count());

        // A text the teacher wrote stays when the kind changes, and an activity that is not needed goes.
        $page->set('activity', (string) $mine->id)->set('subject', 'My words')->set('kind', 'never')->assertSet('subject', 'My words')
            ->set('body', 'Come in')->call('save')->assertHasNoErrors();
        $this->assertSame([Kind::Never, null], [Rule::sole()->kind, Rule::sole()->activity_id]);
    }

    public function test_ten_reminders_are_the_most(): void
    {
        foreach (range(1, 9) as $ignored) {
            $this->rule();
        }
        $page = Livewire::actingAs($this->teacher)->test(CourseReminders::class, ['course' => $this->course])->call('add');
        $other = Livewire::test(CourseReminders::class, ['course' => $this->course])->call('add')->call('save')->assertHasNoErrors()->assertSee('This course has 10 reminders, and that is the most.');

        // Somebody else took the last place while this form was open.
        $page->call('save')->assertHasErrors('kind');
        $this->assertSame(10, Rule::count());
        $other->call('edit', Rule::max('id'))->set('days', '9')->call('save')->assertHasNoErrors();
        $this->assertSame(9, Rule::latest('id')->first()->days);
    }

    public function test_what_a_reminder_is_about_stays_once_it_was_sent(): void
    {
        $rule = $this->rule();
        $page = Livewire::actingAs($this->teacher)->test(CourseReminders::class, ['course' => $this->course])
            ->call('edit', $rule->id)->assertDontSee('This reminder was already sent')->set('kind', 'never');
        $this->sent($rule, $this->student('Sam Student'), '2026-03-01 07:00');

        $page->set('days', '20')->set('body', 'New words')->call('save')->assertHasNoErrors();
        $rule->refresh();
        $this->assertSame([Kind::Away, 20, 'New words'], [$rule->kind, $rule->days, $rule->body]);
        $page->call('edit', $rule->id)->assertSee('This reminder was already sent');

        $page->call('delete', $rule->id)->assertHasNoErrors()->assertSee('No reminders yet');
        $this->assertSame([0, 0], [Rule::count(), Sent::count()]);
        $this->assertDatabaseHas('audit_events', ['name' => 'reminders.deleted', 'course_id' => $this->course->id]);
    }

    public function test_away_and_never_begin_on_the_day_itself(): void
    {
        $away = $this->rule(['days' => 7]);
        $never = $this->rule(['kind' => 'never', 'days' => 7]);

        $this->student('On the border', '2026-03-03 07:00:00');
        $this->student('Just before', '2026-03-03 07:00:01');
        $this->student('New on the border', enrolment: ['created_at' => '2026-03-03 07:00:00']);
        $this->student('New just before', enrolment: ['created_at' => '2026-03-03 07:00:01']);
        // Brought back yesterday, with a visit from long ago.
        $this->student('Back again', '2025-12-01', ['created_at' => '2026-03-09']);
        $this->student('Starts later', enrolment: ['starts_at' => '2026-03-08']);
        // What a restored course knows about visits.
        $this->student('Restored', enrolment: ['last_accessed_at' => '2026-02-01']);

        $this->assertSame(['On the border', 'Restored'], $this->names($away));
        $this->assertSame(['New on the border'], $this->names($never));

        $this->course->update(['starts_at' => '2026-03-04 00:00']);
        $this->assertSame([[], []], [$this->names($away), $this->names($never)]);
    }

    public function test_work_that_is_due_from_the_first_day_until_the_last_moment(): void
    {
        $this->student('Sam Student');
        $activity = $this->activity();
        $rule = $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id, 'days' => 3]);

        foreach (['2026-03-13 07:00:01' => 0, '2026-03-13 07:00:00' => 1, '2026-03-10 07:00:00' => 1, '2026-03-10 06:59:59' => 0, '' => 0] as $due => $number) {
            $activity->update(['due_at' => $due ?: null]);
            $this->assertCount($number, Due::for($rule->fresh()), "due {$due}");
        }

        $activity->update(['due_at' => '2026-03-11', 'opens_at' => '2026-03-10 07:01']);
        $this->assertSame([], $this->names($rule));
        $activity->update(['opens_at' => null, 'closes_at' => '2026-03-10 07:00']);
        $this->assertSame([], $this->names($rule));
    }

    public function test_somebody_who_comes_back_and_stays_away_again_hears_again(): void
    {
        Notification::fake();
        $student = $this->student('Sam Student', '2026-03-03 07:00');
        $this->rule(['days' => 7, 'max_times' => 2]);
        $days = function (int $until): array {
            $sent = [];
            for ($day = 10; $day <= $until; $day++) {
                // The job starts some seconds later or earlier every day.
                $this->travelTo(now()->setDate(2026, 3, $day)->setTime(7, 0, ($day * 7) % 50));
                Reminders::send();
            }

            return Sent::orderBy('id')->get()->map(fn (Sent $one) => $one->sent_at->format('j M'))->all();
        };

        $this->assertSame(['10 Mar', '17 Mar'], $days(26), 'seven days in between, and two at most');

        CourseUserFlag::where('user_id', $student->id)->update(['last_accessed_at' => '2026-03-26 12:00']);
        $this->assertSame(['10 Mar', '17 Mar', '3 Apr', '10 Apr'], $days(31 + 20));
    }

    public function test_the_limit_holds_for_the_other_kinds_too(): void
    {
        Notification::fake();
        $this->student('Nora Never');
        $never = $this->rule(['kind' => 'never', 'days' => 2, 'max_times' => 2]);
        $activity = $this->activity(['due_at' => '2026-03-20 12:00']);
        $work = $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id, 'days' => 5, 'max_times' => 3]);

        foreach (range(10, 22) as $day) {
            $this->travelTo("2026-03-{$day} 07:00");
            Reminders::send();
        }

        $on = fn (Rule $rule) => Sent::where('reminders_rule_id', $rule->id)->orderBy('id')->get()->map(fn (Sent $one) => $one->sent_at->day)->all();
        $this->assertSame([10, 12], $on($never));
        $this->assertSame([16, 17, 18], $on($work), 'once a day from five days before');
    }

    public function test_one_message_a_day_and_the_first_due_date_goes_first(): void
    {
        Notification::fake();
        $student = $this->student('Sam Student', '2026-02-01');
        $away = $this->rule();
        $later = $this->rule(['kind' => 'unfinished', 'activity_id' => $this->activity(['due_at' => '2026-03-12'])->id]);
        $first = $this->rule(['kind' => 'unfinished', 'activity_id' => $this->activity(['due_at' => '2026-03-11 12:00'])->id, 'max_times' => 1]);

        $this->assertSame([[], [], ['Sam Student']], [$this->names($away), $this->names($later), $this->names($first)]);
        Reminders::send();
        Reminders::send();
        $this->travelTo('2026-03-10 23:59:59');
        Reminders::send();
        Notification::assertSentToTimes($student, StudyReminder::class, 1);
        $this->assertSame([[], [], []], [$this->names($away), $this->names($later), $this->names($first)]);

        $this->travelTo('2026-03-11 07:00');
        Reminders::send();
        $this->assertSame([$first->id, $later->id], Sent::orderBy('id')->pluck('reminders_rule_id')->all());

        // Another course does not know about this one.
        $other = Course::factory()->create();
        Enrolment::factory()->create(['course_id' => $other->id, 'user_id' => $student->id, 'created_at' => '2026-01-01']);
        $this->rule(['course_id' => $other->id, 'kind' => 'never']);
        Reminders::send();
        Notification::assertSentToTimes($student, StudyReminder::class, 3);
    }

    public function test_deleting_a_reminder_does_not_make_room_for_a_second_one_that_day(): void
    {
        Notification::fake();
        $student = $this->student('Sam Student', '2026-02-01');
        $first = $this->rule();
        $this->rule(['days' => 5]);
        Reminders::send();

        // Its list of what was sent goes too, and a second run may be waiting.
        Livewire::actingAs($this->teacher)->test(CourseReminders::class, ['course' => $this->course])->call('delete', $first->id);
        $this->assertSame(0, Sent::count());
        Reminders::send();
        Notification::assertSentToTimes($student, StudyReminder::class, 1);

        $this->travelTo('2026-03-11 07:00');
        Reminders::send();
        Notification::assertSentToTimes($student, StudyReminder::class, 2);
    }

    public function test_who_gets_none(): void
    {
        $this->student('Sam Student', '2026-01-10');
        $this->student('Suspended', '2026-01-10')->forceFill(['suspended_at' => now()])->save();
        $this->student('Ended', '2026-01-10', ['ended_at' => '2026-03-01']);
        $this->student('Out of time', '2026-01-10', ['ends_at' => '2026-03-01']);
        $this->student('Finished', '2026-01-10', ['completed_at' => '2026-02-01']);
        $this->student('Teacher', '2026-01-10', ['role' => CourseRole::Teacher]);
        $this->student('Assistant', '2026-01-10', ['role' => CourseRole::Assistant]);
        Preferences::set($this->student('No notices', '2026-01-10'), 'notify.disabled', true);
        $none = $this->student('Not this kind', '2026-01-10');
        Preferences::set($none, 'notify.reminders.study.web', false);
        Preferences::set($none, 'notify.reminders.study.mail', false);
        $mail = $this->student('Only mail', '2026-01-10');
        Preferences::set($mail, 'notify.reminders.study.web', false);
        $rule = $this->rule();

        $this->assertSame(['Only mail', 'Sam Student'], $this->names($rule));

        // Without mail there is no channel left.
        $mail->update(['email_notifications' => false]);
        $this->assertSame(['Sam Student'], $this->names($rule));

        $page = fn () => $this->actingAs($this->teacher)->get(route('reminders.course', $this->course))->assertOk();
        $page()->assertDontSee('No reminders go out');

        foreach ([
            'this course is still a draft' => ['is_published' => false],
            'this course has not started' => ['is_published' => true, 'starts_at' => '2026-03-11'],
            'this course has ended' => ['starts_at' => null, 'ends_at' => '2026-03-09'],
        ] as $why => $values) {
            $this->course->update($values);
            $this->assertSame([], $this->names($rule));
            $page()->assertSee($why);
        }

        Reminders::send();
        $this->assertSame(0, Sent::count());
    }

    public function test_the_preference_is_in_the_list_of_the_student(): void
    {
        $this->actingAs($this->student('Sam Student'))->get(route('preferences.notifications'))->assertOk()->assertSee('Reminders when you stay away from a course or have work due');
    }

    public function test_an_assignment_goes_by_the_own_dates_of_each_student(): void
    {
        $activity = Activity::factory()->for($this->section)->assignment()->create(['completion_rule' => 'submitted', 'due_at' => '2026-03-11', 'closes_at' => '2026-03-14']);
        $rule = $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id, 'days' => 3]);
        $this->student('As everybody');
        $extended = $this->student('With an extension');
        $later = $this->student('Later override');
        $grouped = $this->student('Group override');
        AssignmentOverride::create(['activity_id' => $activity->id, 'user_id' => $later->id, 'due_at' => '2026-04-01', 'closes_at' => '2026-04-02']);
        $group = $this->group($grouped);
        AssignmentOverride::create(['activity_id' => $activity->id, 'group_id' => $group->id, 'due_at' => '2026-04-01', 'closes_at' => '2026-04-02']);
        Submissions::extend($activity, $extended, now()->addDays(20));

        $this->assertSame(['As everybody'], $this->names($rule));

        $this->travelTo('2026-03-29 07:00');
        $this->assertSame(['Group override', 'Later override', 'With an extension'], $this->names($rule));

        // The extension of a group holds for all its members.
        $activity->assignment->update(['team_submission' => true]);
        Submission::query()->delete();
        AssignmentOverride::query()->delete();
        Submission::factory()->create(['activity_id' => $activity->id, 'user_id' => $extended->id, 'group_id' => $group->id, 'extended_until' => '2026-03-30']);
        $this->assertSame(['Group override'], $this->names($rule));
    }

    public function test_a_quiz_goes_by_the_own_dates_of_each_student(): void
    {
        $activity = Activity::factory()->for($this->section)->quiz()->create(['completion_rule' => 'submitted', 'due_at' => '2026-03-11']);
        $rule = $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id, 'days' => 3]);
        $this->student('As everybody');
        QuizOverride::factory()->create(['activity_id' => $activity->id, 'user_id' => $this->student('Later override')->id, 'due_at' => '2026-04-01']);
        QuizOverride::factory()->create(['activity_id' => $activity->id, 'user_id' => $this->student('Closed already')->id, 'closes_at' => '2026-03-09']);
        QuizOverride::factory()->create(['activity_id' => $activity->id, 'user_id' => null, 'group_id' => $this->group($this->student('Group override'))->id, 'due_at' => '2026-04-01']);

        $this->assertSame(['As everybody'], $this->names($rule));
        $this->travelTo('2026-03-30');
        $this->assertSame(['Group override', 'Later override'], $this->names($rule));
    }

    public function test_finished_and_closed_work_is_left_alone(): void
    {
        $activity = Activity::factory()->for($this->section)->assignment()->create(['completion_rule' => 'graded', 'due_at' => '2026-03-11']);
        $rule = $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id]);
        $this->student('Still to do');
        ActivityCompletion::factory()->create(['activity_id' => $activity->id, 'user_id' => $this->student('Finished')->id]);
        Submission::factory()->submitted()->create(['activity_id' => $activity->id, 'user_id' => $this->student('Waits for a mark')->id]);
        Submission::factory()->create(['activity_id' => $activity->id, 'user_id' => $this->student('Has a draft')->id]);
        $member = $this->student('In the group');
        $group = $this->group($member);
        $this->assertSame(['Has a draft', 'In the group', 'Still to do'], $this->names($rule));

        $only = ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => [['type' => 'group', 'group_id' => $group->id, 'show' => true]]];
        $activity->update(['availability' => $only]);
        $this->assertSame(['In the group'], $this->names($rule));
        $activity->update(['availability' => null]);
        $this->section->update(['availability' => $only]);
        $this->assertSame(['In the group'], $this->names($rule));
    }

    public function test_the_page_says_why_a_reminder_reaches_nobody(): void
    {
        $this->student('Sam Student');
        $activity = $this->activity(['due_at' => '2026-03-11', 'title' => 'Essay']);
        $rule = $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id]);
        $says = function (string $text) use ($rule): void {
            $this->assertSame([], $this->names($rule));
            $this->actingAs($this->teacher)->get(route('reminders.course', $this->course))->assertOk()->assertSee($text);
        };
        $this->assertSame(['Sam Student'], $this->names($rule));

        $activity->update(['is_visible' => false]);
        $says('its activity is hidden from students');
        $activity->update(['is_visible' => true, 'completion_rule' => 'none']);
        $says('its activity has no completion conditions');
        $activity->update(['completion_rule' => 'manual']);
        $this->course->update(['completion_enabled' => false]);
        $says('completion tracking is off for this course');
        $this->course->update(['completion_enabled' => true]);
        $this->section->update(['is_visible' => false]);
        $says('its activity is hidden from students');
        $this->section->update(['is_visible' => true]);
        $activity->update(['due_at' => null]);
        $says('This activity has no due date.');
        DB::table('activities')->where('id', $activity->id)->update(['type' => 'goneplugin']);
        $says('its activity is not available at the moment');
        $activity->delete();
        $says('its activity is gone');
        $rule->update(['activity_id' => null]);
        $says('its activity is gone');

        Reminders::send();
        $this->assertSame(0, Sent::count());
        Livewire::test(CourseReminders::class, ['course' => $this->course])->call('edit', $rule->id)->call('save')->assertHasErrors('activity');
    }

    public function test_the_preview_is_what_goes_out(): void
    {
        Notification::fake();
        $activity = $this->activity(['due_at' => '2026-03-12']);
        $done = $this->student('Done', '2026-02-01');
        ActivityCompletion::factory()->create(['activity_id' => $activity->id, 'user_id' => $done->id]);
        $this->student('Away', '2026-02-01');
        $this->student('Never');
        $this->student('Here', '2026-03-10 06:00');
        $rules = collect([$this->rule(), $this->rule(['kind' => 'never']), $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id]), $this->rule(['is_on' => false])]);

        $preview = $rules->mapWithKeys(fn (Rule $rule) => [$rule->id => $this->names($rule)]);
        $this->assertSame([['Done'], [], ['Away', 'Here', 'Never'], []], $preview->values()->all());

        Reminders::send();
        $this->assertSame($preview->all(), $rules->mapWithKeys(fn (Rule $rule) => [$rule->id => $rule->sent()->with('user')->get()->pluck('user.name')->sort()->values()->all()])->all());
        Notification::assertCount(4);

        // Off, the last one waits behind those that are on.
        Sent::query()->delete();
        Rule::query()->update(['is_on' => false]);
        $this->assertSame(['Away', 'Done'], $this->names($rules->last()));
    }

    public function test_the_row_is_there_before_the_message_leaves(): void
    {
        $student = $this->student('Sam Student', '2026-01-10');
        $this->rule();
        Exceptions::fake();
        $this->app['events']->listen(NotificationSending::class, function (): void {
            throw new RuntimeException('The queue is gone');
        });

        Reminders::send();
        Exceptions::assertReported(RuntimeException::class);
        $this->assertSame([$student->id], Sent::pluck('user_id')->all());

        $this->app['events']->forget(NotificationSending::class);
        Reminders::send();
        $this->assertSame([1, 0], [Sent::count(), $student->notifications()->count()]);
    }

    public function test_one_message_that_fails_does_not_stop_the_rest_of_the_course(): void
    {
        $this->student('Ann First', '2026-01-10');
        $second = $this->student('Bob Second', '2026-01-10');
        $this->rule();
        Exceptions::fake();
        $this->app['events']->listen(NotificationSending::class, function (NotificationSending $event): void {
            if ($event->notifiable->name === 'Ann First') {
                throw new RuntimeException('No way');
            }
        });

        Reminders::send();

        Exceptions::assertReported(RuntimeException::class);
        $this->assertSame(1, $second->notifications()->count());
        $this->assertSame(1, AuditEvent::where('name', 'reminders.sent')->count());
    }

    public function test_a_broken_course_does_not_stop_the_others(): void
    {
        Notification::fake();
        $this->student('Sam Student', '2026-01-10');
        $broken = $this->rule();
        $other = Course::factory()->create();
        $reached = User::factory()->create();
        Enrolment::factory()->create(['course_id' => $other->id, 'user_id' => $reached->id, 'created_at' => '2026-01-01']);
        $this->rule(['course_id' => $other->id, 'kind' => 'never']);
        Exceptions::fake();
        Rule::retrieved(fn (Rule $rule) => $rule->id === $broken->id ? throw new RuntimeException('Broken') : null);

        Reminders::send();

        Exceptions::assertReported(RuntimeException::class);
        $this->assertSame([$reached->id], Sent::pluck('user_id')->all());
        Notification::assertSentToTimes($reached, StudyReminder::class, 1);
    }

    public function test_the_job_is_in_the_plan_of_the_server(): void
    {
        $this->student('Sam Student', '2026-01-10');
        $this->rule();

        // The scheduler was made before the test loaded the plugin.
        $this->app->forgetInstance(Schedule::class);
        $task = collect(app(Schedule::class)->events())->sole(fn (Event $event) => $event->description === 'reminders-send');
        $this->assertSame(['0 7 * * *', true], [$task->expression, $task->withoutOverlapping]);
        $task->run($this->app);
        $this->assertSame(1, Sent::count());

        $this->assertSame('2026-03-11 07:00:00', (string) Reminders::next());
        $this->travelTo('2026-03-12 06:59');
        $this->assertSame('2026-03-12 07:00:00', (string) Reminders::next());
    }

    public function test_the_number_of_queries_does_not_grow_with_the_class(): void
    {
        Notification::fake();
        $work = Activity::factory()->for($this->section)->assignment()->create(['completion_rule' => 'graded', 'due_at' => '2026-03-12']);
        $quiz = Activity::factory()->for($this->section)->quiz()->create(['completion_rule' => 'submitted', 'due_at' => '2026-03-12']);
        QuizOverride::factory()->create(['activity_id' => $quiz->id, 'user_id' => null, 'group_id' => $this->group($this->teacher)->id, 'due_at' => '2026-03-11']);
        $rules = [$this->rule(), $this->rule(['kind' => 'unfinished', 'activity_id' => $work->id]), $this->rule(['kind' => 'unfinished', 'activity_id' => $quiz->id]), $this->rule(['kind' => 'never', 'is_on' => false])];
        $grow = function (int $number): void {
            User::factory()->count($number)->create()->each(function (User $user): void {
                Enrolment::factory()->create(['course_id' => $this->course->id, 'user_id' => $user->id, 'created_at' => '2026-01-01']);
                CourseUserFlag::create(['course_id' => $this->course->id, 'user_id' => $user->id, 'last_accessed_at' => '2026-02-01']);
            });
        };
        $count = function (callable $what): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $what();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $all = function () use ($rules, $count): array {
            Sent::query()->delete();
            AuditEvent::where('name', 'reminders.sent')->delete();
            $page = Livewire::actingAs($this->teacher->fresh())->test(CourseReminders::class, ['course' => $this->course->fresh()]);

            return [...array_map(fn (Rule $rule) => $count(fn () => Due::for($rule->fresh())), $rules),
                $count(fn () => $page->call('preview', $rules[1]->id)), $count(fn () => Reminders::send()), $count(fn () => $page->call('$refresh'))];
        };

        $grow(30);
        $all(); // the first run also reads the settings of the site
        $few = $all();
        $this->assertSame(30, Sent::count());
        $grow(60);

        $this->assertSame($few, $all());
        $this->assertSame(90, Sent::count());
    }

    public function test_what_was_sent_comes_in_pages(): void
    {
        $rule = $this->rule();
        foreach (range(10, 36) as $number) {
            $this->sent($rule, $this->student("Student {$number}!"), now()->subDays(40 - $number));
        }

        Livewire::actingAs($this->teacher)->test(CourseReminders::class, ['course' => $this->course])
            ->assertSeeInOrder(['Student 36!', 'Student 12!'])->assertDontSee('Student 11!')
            ->call('nextPage')->assertSeeInOrder(['Student 11!', 'Student 10!'])->assertDontSee('Student 12!');
    }

    public function test_your_data_has_what_was_sent_to_you(): void
    {
        $student = $this->student('Sam Student');
        $rule = $this->rule(['subject' => '{name}, back to {course}']);
        $this->sent($rule, $student, '2026-03-01 07:00');
        $this->sent($rule, $this->student('Olga Other'), '2026-03-02 07:00');
        $this->course->delete();

        $data = ExportPersonalData::data($student)['reminders'];
        $this->assertCount(1, $data);
        $this->assertSame(['Rivers', 'Sam Student, back to Rivers', '2026-03-01 07:00:00'], [$data[0]['course'], $data[0]['subject'], (string) $data[0]['sent_at']]);
        $this->assertSame([], ExportPersonalData::data($this->teacher)['reminders']);
    }

    public function test_erasing_a_person_deletes_what_was_sent_to_them(): void
    {
        $rule = $this->rule();
        [$gone, $other] = [$this->student('Sam Student', '2026-01-10'), $this->student('Olga Other', '2026-01-10')];
        $this->sent($rule, $gone, '2026-03-01 07:00');
        $this->sent($rule, $other, '2026-03-01 07:00');

        Accounts::erase($gone);

        $this->assertSame([$other->id], Sent::pluck('user_id')->all());
        $this->assertSame(['Olga Other'], $this->names($rule));

        // The daily run was just busy with this person.
        $this->sent($rule, $gone, now());
        Reminders::send();
        $this->assertSame([$other->id, $other->id], Sent::pluck('user_id')->all());
        $this->actingAs($this->teacher)->get(route('reminders.course', $this->course))->assertOk();
    }

    public function test_a_backup_brings_the_reminders_without_what_was_sent(): void
    {
        Storage::fake('local');
        Notification::fake();
        $student = $this->student('Sam Student', '2026-02-01', ['last_accessed_at' => '2026-02-01']);
        $activity = $this->activity(['title' => 'Essay']);
        $this->sent($this->rule(['subject' => 'Come back']), $student, '2026-03-01 07:00');
        $this->rule(['kind' => 'unfinished', 'activity_id' => $activity->id, 'days' => 9, 'max_times' => 2, 'is_on' => false]);
        $this->rule(['kind' => 'unfinished', 'activity_id' => tap($this->activity())->delete()->id]);
        $admin = User::factory()->admin()->create();
        $file = sys_get_temp_dir().'/reminders-'.uniqid().'.zip';

        try {
            foreach ([true, false] as $people) {
                Writer::write($this->course, $file, people: $people, files: false);
                $archive = Archive::open($file);
                [$copy] = Restorer::restore($archive, $admin, ['title' => 'Copy', 'code' => 'COPY-'.(int) $people, 'category_id' => Category::factory()->create()->id], $people);
                $archive->close();

                $rules = Rule::where('course_id', $copy->id)->orderBy('id')->get();
                $this->assertSame(['Come back', true, Kind::Away], [$rules[0]->subject, $rules[0]->is_on, $rules[0]->kind]);
                $this->assertSame([$copy->activities()->where('title', 'Essay')->value('id'), 9, 2, false], [$rules[1]->activity_id, $rules[1]->days, $rules[1]->max_times, $rules[1]->is_on]);
                $this->assertNull($rules[2]->activity_id);
                $this->assertSame(0, Sent::whereIn('reminders_rule_id', $rules->modelKeys())->count());
                $this->actingAs($admin)->get(route('reminders.course', $copy))->assertOk()->assertSee('its activity is gone');
            }
        } finally {
            File::delete($file);
        }

        $this->assertSame(1, Sent::count());
    }

    public function test_a_course_that_comes_back_does_not_write_to_everybody_on_its_first_day(): void
    {
        Storage::fake('local');
        Notification::fake();
        $this->student('Sam Student', '2026-02-01', ['last_accessed_at' => '2026-02-01']);
        $this->student('Nora Never');
        $this->rule(['days' => 3]);
        $this->rule(['kind' => 'never', 'days' => 3]);
        $admin = User::factory()->admin()->create();
        $file = sys_get_temp_dir().'/reminders-'.uniqid().'.zip';

        try {
            Writer::write($this->course, $file, people: true, files: false);
            $archive = Archive::open($file);
            [$copy] = Restorer::restore($archive, $admin, ['title' => 'Back', 'code' => 'BACK', 'category_id' => Category::factory()->create()->id], true);
            $archive->close();
        } finally {
            File::delete($file);
        }

        // Lost in the bin, and its backup stays a draft for longer than the days of its reminders.
        $this->course->delete();
        $send = function (string $day): array {
            $this->travelTo("{$day} 07:00");
            Reminders::send();

            return Sent::with('user')->get()->pluck('user.name')->sort()->values()->all();
        };
        $this->assertSame([], $send('2026-03-19'));
        $copy->update(['is_published' => true]);
        $this->assertSame([], $send('2026-03-20'));
        $this->assertSame([], $send('2026-03-21'));
        $this->assertSame(['Nora Never', 'Sam Student'], $send('2026-03-22'));

        // The same goes for a deleted course that is brought back.
        Sent::query()->delete();
        $copy->delete();
        $this->travelTo('2026-04-20 12:00');
        $this->course->restore();
        $this->assertSame([], $send('2026-04-21'));
        $this->assertSame([], $send('2026-04-23'));
        $this->assertSame(['Nora Never', 'Sam Student'], $send('2026-04-24'));
    }

    public function test_a_copy_of_a_course_writes_only_to_students_who_had_the_time_to_come(): void
    {
        Storage::fake('local');
        Notification::fake();
        $student = $this->student('Sam Student', '2026-02-01');
        $this->rule(['days' => 3]);
        $this->rule(['kind' => 'never', 'days' => 3]);
        $copy = CourseCopy::create(['source_id' => $this->course->id, 'user_id' => User::factory()->manager()->create()->id, 'settings' => [
            'title' => 'Next year', 'code' => 'NEXT', 'category_id' => Category::factory()->create()->id, 'is_published' => true, 'starts_at' => null, 'ends_at' => null,
        ]]);
        (new CopyCourse($copy))->handle();
        $rules = Rule::where('course_id', $copy->fresh()->target_id)->orderBy('id')->get();
        $this->travelTo('2026-04-10 07:00');
        $this->assertSame([true, true, [], []], [$rules[0]->is_on, $rules[1]->is_on, $this->names($rules[0]), $this->names($rules[1])]);

        Enrolments::add(Course::find($copy->target_id), $student, CourseRole::Student);
        $this->travelTo('2026-04-13 06:59');
        $this->assertSame([[], []], [$this->names($rules[0]), $this->names($rules[1])]);
        $this->travelTo('2026-04-13 07:00');
        $this->assertSame([[], ['Sam Student']], [$this->names($rules[0]), $this->names($rules[1])]);
    }

    public function test_a_reset_of_the_course_keeps_what_was_sent(): void
    {
        $rule = $this->rule();
        $this->sent($rule, $this->student('Sam Student'), '2026-03-01 07:00');

        ResetCourse::run($this->course, ['completion' => true]);

        $this->assertSame([1, 1], [Rule::count(), Sent::count()]);
    }

    /** @param  array<string, mixed>  $enrolment */
    private function student(string $name, ?string $seen = null, array $enrolment = []): User
    {
        $user = User::factory()->create(['name' => $name]);
        Enrolment::factory()->create($enrolment + ['course_id' => $this->course->id, 'user_id' => $user->id, 'created_at' => '2026-01-01']);

        if ($seen) {
            CourseUserFlag::create(['course_id' => $this->course->id, 'user_id' => $user->id, 'last_accessed_at' => $seen]);
        }

        return $user;
    }

    /** @param  array<string, mixed>  $values */
    private function rule(array $values = []): Rule
    {
        return Rule::create($values + ['course_id' => $this->course->id, 'kind' => 'away', 'days' => 7, 'max_times' => 5, 'subject' => 'Hello {name}', 'body' => 'Come to {course}', 'is_on' => true]);
    }

    /** @param  array<string, mixed>  $values */
    private function activity(array $values = []): Activity
    {
        return Activity::factory()->for($this->section)->page()->create($values + ['completion_rule' => 'manual']);
    }

    private function group(User ...$people): Group
    {
        $group = Group::factory()->for($this->course)->create();
        DB::table('group_members')->insert(array_map(fn (User $user) => ['group_id' => $group->id, 'user_id' => $user->id, 'added_at' => now()], $people));

        return $group;
    }

    private function sent(Rule $rule, User $user, mixed $at): void
    {
        Sent::create(['reminders_rule_id' => $rule->id, 'user_id' => $user->id, 'sent_at' => $at]);
    }

    /** @return list<string> who would get it now, by name */
    private function names(Rule $rule): array
    {
        return Due::for($rule->fresh())->pluck('name')->sort()->values()->all();
    }
}
