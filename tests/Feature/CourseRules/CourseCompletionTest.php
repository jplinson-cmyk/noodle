<?php

namespace Tests\Feature\CourseRules;

use App\Completion\Completion;
use App\Courses\CheckCompletion;
use App\Courses\CourseCompletion;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Livewire\CourseTools\CompletionReport;
use App\Livewire\CourseTools\CompletionSettings;
use App\Livewire\CourseTools\CourseStatus;
use App\Livewire\CourseTools\MyCompletion;
use App\Models\Activity;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\User;
use App\People\RoleSwitch;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Livewire\Livewire;

class CourseCompletionTest extends CourseRulesTestCase
{
    public function test_a_teacher_sets_the_conditions_and_students_are_checked_at_once(): void
    {
        [$one, $two] = [$this->activity(['completion_rule' => 'manual']), $this->activity(['completion_rule' => 'manual'])];
        Completion::record($one, $this->student, 'manual');
        $this->assertNull($this->finished());

        Livewire::actingAs($this->teacher)->test(CompletionSettings::class, ['course' => $this->course])
            ->set('activityIds', [(string) $one->id, (string) $two->id])->set('activityMatch', 'any')
            ->call('save')->assertHasNoErrors();

        $this->assertSame([$one->id, $two->id], $this->course->refresh()->completion_criteria['activities']['ids']);
        $this->assertNotNull($this->finished());
        $this->assertDatabaseHas('audit_events', ['name' => 'course.updated', 'course_id' => $this->course->id]);
    }

    public function test_activities_in_a_subsection_are_listed_after_their_section(): void
    {
        $this->activity(['title' => 'Outside', 'completion_rule' => 'manual']);
        $holder = $this->activity(['title' => 'Extra practice', 'type' => 'subsection']);
        $inner = $holder->subsection()->create(['course_id' => $this->course->id, 'title' => '', 'position' => 0]);
        Activity::factory()->for($inner)->create(['course_id' => $this->course->id, 'title' => 'Inside', 'completion_rule' => 'manual']);

        Livewire::actingAs($this->teacher)->test(CompletionSettings::class, ['course' => $this->course])
            ->assertSeeInOrder(['Week one', 'Outside', 'Extra practice', 'Inside'])->assertDontSee('Section 0');
    }

    public function test_an_activity_of_another_course_cannot_be_a_condition(): void
    {
        $foreign = Activity::factory()->create(['completion_rule' => 'manual']);
        $untracked = $this->activity();

        foreach ([$foreign, $untracked] as $activity) {
            Livewire::actingAs($this->teacher)->test(CompletionSettings::class, ['course' => $this->course])
                ->set('activityIds', [(string) $activity->id])->call('save')->assertHasErrors('activityIds.0');
        }

        $this->assertNull($this->course->refresh()->completion_criteria);
    }

    public function test_the_form_needs_a_value_for_what_is_switched_on(): void
    {
        Livewire::actingAs($this->teacher)->test(CompletionSettings::class, ['course' => $this->course])
            ->set('dateOn', true)->set('gradeOn', true)->set('grade', '101')
            ->call('save')->assertHasErrors(['date', 'grade'])
            ->set('date', '2030-01-01T09:00')->set('grade', '60')->set('self', true)
            ->call('save')->assertHasNoErrors();

        $criteria = $this->course->refresh()->completion_criteria;
        $this->assertSame(60, (int) $criteria['grade']);
        $this->assertTrue($criteria['self']);
        $this->assertArrayNotHasKey('activities', $criteria);
    }

    public function test_a_course_total_counts_only_when_it_is_released(): void
    {
        $this->course->update(['completion_criteria' => ['match' => 'all', 'grade' => 50]]);
        $item = GradeBook::itemFor(Activity::factory()->for($this->section)->assignment()->create(['course_id' => $this->course->id]));
        GradeBook::updateItem($item, ['max_points' => 10, 'is_visible' => false]);

        GradeBook::record($item->refresh(), $this->student, 8, null, $this->teacher);
        $this->assertNull($this->finished());

        GradeBook::updateItem($item, ['is_visible' => true]);
        $this->assertNotNull($this->finished());

        GradeBook::record($item->refresh(), $this->student, 4, null, $this->teacher);
        $this->assertNull($this->finished());
    }

    public function test_a_date_condition_is_checked_when_the_time_comes(): void
    {
        $this->course->update(['completion_criteria' => ['match' => 'all', 'date' => now()->addHour()->toIso8601ZuluString()]]);

        CourseCompletion::evaluateDates();
        $this->assertNull($this->finished());

        $this->travel(2)->hours();
        CourseCompletion::evaluateDates();
        $this->assertNotNull($this->finished());
    }

    public function test_a_student_marks_the_course_complete_only_when_asked_to(): void
    {
        $this->actingAs($this->student)->get(route('courses.completion.mine', $this->course))->assertForbidden();

        $this->course->update(['completion_criteria' => ['match' => 'all', 'grade' => 50]]);
        Livewire::actingAs($this->student)->test(MyCompletion::class, ['course' => $this->course->fresh()])
            ->assertSee('Course total of at least 50%')->assertDontSee('Mark course complete')
            ->call('complete')->assertForbidden();

        $this->course->update(['completion_criteria' => ['match' => 'all', 'self' => true]]);
        Livewire::actingAs($this->student)->test(MyCompletion::class, ['course' => $this->course->fresh()])
            ->assertSee('Mark course complete')->call('complete')->assertHasNoErrors()->assertDontSee('Mark course complete');

        $this->assertNotNull($this->finished());
        $this->actingAs($this->teacher)->get(route('courses.completion.mine', $this->course))->assertForbidden();
    }

    public function test_only_staff_see_the_report_and_only_teachers_the_settings(): void
    {
        $assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $pages = fn (User $person) => array_map(
            fn (string $page) => $this->actingAs($person)->get(route($page, $this->course))->getStatusCode(),
            ['courses.completion', 'courses.completion.report', 'courses.completion.export'],
        );

        $this->assertSame([200, 200, 200], $pages($this->teacher));
        $this->assertSame([403, 200, 200], $pages($assistant));
        $this->assertSame([403, 403, 403], $pages($this->student));
        $this->assertSame([404, 404, 404], $pages(User::factory()->create()));
    }

    public function test_the_report_shows_who_met_what_without_a_query_for_each_student(): void
    {
        $task = $this->activity(['completion_rule' => 'manual']);
        $this->course->update(['completion_criteria' => ['match' => 'all', 'activities' => ['match' => 'all', 'ids' => [$task->id]], 'grade' => 40, 'self' => true]]);
        Completion::record($task, $this->student, 'manual');
        $this->student->update(['name' => 'Ada Example']);

        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::actingAs($this->teacher->fresh())->test(CompletionReport::class, ['course' => $this->course->fresh()])
                ->assertSeeInOrder(['1 activity done', 'Course total of at least 40%', 'Ada Example', 'Yes', 'No', 'No', 'Not finished']);
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        $count(); // fills the caches
        $few = $count();
        User::factory()->count(8)->enrolledIn($this->course)->create();
        $this->assertSame($few, $count());

        Livewire::actingAs($this->teacher)->test(CompletionReport::class, ['course' => $this->course])
            ->set('search', 'nobody like this')->assertSee('No students found');
    }

    public function test_the_file_has_every_student_and_no_formulas(): void
    {
        $this->student->update(['name' => '=1+1']);
        Completion::record($this->activity(['completion_rule' => 'manual']), $this->student, 'manual');

        $csv = $this->actingAs($this->teacher)->get(route('courses.completion.export', $this->course))->assertOk()->streamedContent();

        $this->assertStringContainsString("'=1+1", $csv);
        $this->assertStringContainsString($this->student->email, $csv);
        $this->assertStringContainsString('Yes', $csv);
        $this->assertStringNotContainsString($this->teacher->email, $csv);
    }

    public function test_with_separate_groups_an_assistant_sees_only_their_own_students(): void
    {
        $assistant = User::factory()->enrolledIn($this->course, CourseRole::Assistant)->create();
        $mine = User::factory()->enrolledIn($this->course)->create(['name' => 'Mine Alone']);
        $this->student->update(['name' => 'Other Group']);
        $this->course->update(['group_mode' => 'separate']);
        Groups::add(Group::factory()->for($this->course)->create(), [$assistant->id, $mine->id]);

        $csv = fn (User $person) => $this->actingAs($person)->get(route('courses.completion.export', $this->course))->assertOk()->streamedContent();

        Livewire::actingAs($assistant)->test(CompletionReport::class, ['course' => $this->course->fresh()])->assertSee('Mine Alone')->assertDontSee('Other Group');
        $this->assertStringContainsString('Mine Alone', $csv($assistant));
        $this->assertStringNotContainsString($this->student->email, $csv($assistant));

        Livewire::actingAs($this->teacher)->test(CompletionReport::class, ['course' => $this->course->fresh()])->assertSee(['Mine Alone', 'Other Group']);
        $this->assertStringContainsString($this->student->email, $csv($this->teacher));
    }

    public function test_checking_a_whole_course_takes_no_queries_for_each_student(): void
    {
        $task = $this->activity(['completion_rule' => 'manual']);

        foreach ([null, ['match' => 'all', 'activities' => ['match' => 'all', 'ids' => [$task->id]], 'grade' => 40]] as $criteria) {
            $this->course->update(['completion_criteria' => $criteria]);
            $count = function (): int {
                DB::flushQueryLog();
                DB::enableQueryLog();
                CourseCompletion::evaluateAll($this->course->fresh());
                DB::disableQueryLog();

                return count(DB::getQueryLog());
            };

            $few = $count();
            User::factory()->count(6)->enrolledIn($this->course)->create();
            $this->assertSame($few, $count());
        }
    }

    public function test_gradebook_changes_queue_one_check_and_only_when_they_matter(): void
    {
        $item = GradeBook::itemFor(Activity::factory()->for($this->section)->assignment()->create(['course_id' => $this->course->id]));
        $this->course->update(['completion_criteria' => ['match' => 'all', 'grade' => 50]]);
        Queue::fake();

        GradeBook::updateItem($item->refresh(), ['title' => 'Another title']);
        Queue::assertNotPushed(CheckCompletion::class);

        GradeBook::updateItem($item->refresh(), ['weight' => 30]);
        GradeBook::updateItem($item->refresh(), ['weight' => 40]);
        Queue::assertPushedTimes(CheckCompletion::class, 1);
    }

    public function test_chosen_activities_that_nobody_can_do_any_more_are_left_out(): void
    {
        $task = $this->activity(['completion_rule' => 'manual']);
        $this->course->update(['completion_criteria' => ['match' => 'all', 'activities' => ['match' => 'all', 'ids' => [$task->id]], 'self' => true]]);
        Livewire::actingAs($this->teacher)->test(CompletionSettings::class, ['course' => $this->course->fresh()])->assertDontSee('This condition is left out');

        $task->update(['completion_rule' => 'none']);
        CourseCompletion::completeSelf($this->course->fresh(), $this->student);
        $this->assertNotNull($this->finished());

        Livewire::actingAs($this->teacher)->test(CompletionSettings::class, ['course' => $this->course->fresh()])
            ->assertSee('This condition is left out')->assertSet('activityIds', [])->call('save')->assertHasNoErrors();
        $this->assertArrayNotHasKey('activities', $this->course->refresh()->completion_criteria);
    }

    public function test_a_teacher_trying_out_the_student_role_sees_the_page_without_a_button(): void
    {
        $this->course->update(['completion_criteria' => ['match' => 'all', 'self' => true]]);
        $this->actingAs($this->teacher);
        RoleSwitch::start($this->course, 'student');

        $this->get(route('courses.completion.mine', $this->course))->assertOk()
            ->assertSee('Student marked the course complete')->assertDontSee('Mark course complete');
    }

    public function test_the_course_page_part_shows_the_button_and_then_the_badge(): void
    {
        $status = fn (User $person) => Livewire::actingAs($person)->test(CourseStatus::class, ['course' => $this->course->fresh()]);
        $status($this->student)->assertDontSee(['Course complete', 'Mark course complete'])->call('complete')->assertForbidden();

        $this->course->update(['completion_criteria' => ['match' => 'all', 'self' => true]]);
        $status($this->teacher)->assertDontSee('Mark course complete')->call('complete')->assertForbidden();
        $this->actingAs($this->student)->get(route('courses.show', $this->course))->assertSee('Mark course complete');
        $status($this->student)->assertSee('Mark course complete')->assertDontSee('Course complete')
            ->call('complete')->assertSee('Course complete')->assertDontSee('Mark course complete');
        $this->assertNotNull($this->finished());
        $this->get(route('courses.show', $this->course))->assertSee('Course complete');
    }

    private function finished(): mixed
    {
        return Enrolment::where('course_id', $this->course->id)->where('user_id', $this->student->id)->sole()->completed_at;
    }
}
