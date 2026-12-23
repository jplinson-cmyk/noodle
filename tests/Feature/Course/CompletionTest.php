<?php

namespace Tests\Feature\Course;

use App\Activities\ActivityTypes;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Grades\GradeBook;
use App\Livewire\Content\ActivityPage;
use App\Livewire\Content\CoursePage;
use App\Livewire\Content\EditActivity;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Livewire\Livewire;
use Tests\Feature\Content\ContentTestCase;

class CompletionTest extends ContentTestCase
{
    /** Opens in ten years, so nobody is let in. @return array<string, mixed> */
    private function shut(bool $shown): array
    {
        return ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => [
            ['type' => 'date', 'direction' => 'from', 'at' => now()->addYears(10)->toIso8601String(), 'show' => $shown],
        ]];
    }

    /** @param array<string, mixed> $more */
    private function page(string $rule, array $more = []): Activity
    {
        return Activity::factory()->for($this->section)->page()->create(['completion_rule' => $rule, ...$more]);
    }

    private function assignment(string $rule): Activity
    {
        $activity = Activity::factory()->for($this->section)->assignment()->create(['completion_rule' => $rule, 'title' => 'Essay']);
        GradeBook::itemFor($activity)->update(['max_points' => 100, 'pass_points' => 50, 'is_visible' => true]);

        return $activity->fresh();
    }

    private function isDone(Activity $activity, User $student): bool
    {
        return $activity->completions()->whereBelongsTo($student)->exists();
    }

    public function test_progress_leaves_out_what_this_student_is_never_shown(): void
    {
        $student = $this->person('student');
        $this->page('manual');
        $this->page('manual', ['availability' => $this->shut(shown: true)]);
        $this->page('manual', ['availability' => $this->shut(shown: false)]);

        $this->assertSame(['completed' => 0, 'tracked' => 2], Completion::progress($this->course, $student));

        // Everything in a section they cannot go into is out of sight too.
        $this->section->forceFill(['availability' => $this->shut(shown: true)])->save();
        $this->assertSame(['completed' => 0, 'tracked' => 0], Completion::progress($this->course, $student));
    }

    public function test_undoing_a_tick_closes_what_it_had_opened_at_once(): void
    {
        $student = $this->person('student');
        $first = $this->page('manual');
        $needs = fn (Activity $other) => ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => [
            ['type' => 'completion', 'activity_id' => $other->id, 'state' => 'complete', 'show' => true],
        ]];
        $second = $this->page('manual', ['availability' => $needs($first)]);

        Completion::record($first, $student, 'manual');
        $this->assertTrue($second->access($student)->open);
        Completion::forget($first, $student);
        $this->assertFalse($second->access($student)->open);
    }

    public function test_changing_the_rule_removes_old_completions_in_one_go(): void
    {
        Queue::fake();
        $queries = function (int $students): int {
            $activity = $this->page('manual');
            User::factory()->count($students)->enrolledIn($this->course)->create()
                ->each(fn (User $student) => ActivityCompletion::factory()->create(['activity_id' => $activity->id, 'user_id' => $student->id]));
            $activity->update(['completion_rule' => 'submitted']);

            DB::enableQueryLog();
            DB::flushQueryLog();
            Completion::recheck($activity->fresh());
            DB::disableQueryLog();
            $this->assertSame(0, $activity->completions()->count());

            return count(DB::getQueryLog());
        };

        $this->assertSame($queries(2), $queries(8));
    }

    public function test_whoever_handed_in_work_has_also_viewed_the_activity(): void
    {
        [$student, $ticked] = [$this->person('student'), $this->person('student')];
        $activity = $this->assignment('submitted');
        Submission::factory()->submitted()->create(['activity_id' => $activity->id, 'user_id' => $student->id]);
        Completion::record($activity, $student, 'submitted');
        // The clean-up job deletes old page views, so there is no trace of this student opening it.
        AuditEvent::where('name', 'activity.viewed')->delete();

        $change = fn (Activity $activity) => Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity->fresh()])
            ->set('completion_rule', 'viewed')->call('save')->assertHasNoErrors();

        $change($activity);
        $this->assertTrue($this->isDone($activity, $student));

        // A tick can be made without opening the activity, so it says nothing about viewing.
        $page = $this->page('manual');
        Completion::record($page, $ticked, 'manual');
        $change($page);
        $this->assertFalse($this->isDone($page, $ticked));
    }

    public function test_a_released_mark_below_the_pass_mark_shows_as_failed(): void
    {
        [$student, $other] = [$this->person('student'), $this->person('student')];
        $activity = $this->assignment('passed');
        $item = GradeBook::itemFor($activity);
        $item->update(['is_visible' => false]);
        GradeBook::record($item->fresh(), $student, 40);
        $see = fn (User $user) => Livewire::actingAs($user->fresh())->test(CoursePage::class, ['course' => $this->course]);

        // Not before the mark is released: the pill would give it away.
        $see($student)->assertSee('To do')->assertDontSee('Failed');

        $item->fresh()->update(['is_visible' => true]);
        $see($student)->assertSee('Failed')->assertDontSee('To do');
        $see($other)->assertSee('To do')->assertDontSee('Failed');
        Livewire::actingAs($student->fresh())->test(ActivityPage::class, ['activity' => $activity])->assertSee('Failed');

        GradeBook::record($item->fresh(), $student, 60);
        $see($student)->assertSee('Done')->assertDontSee('Failed');
    }

    public function test_receiving_any_released_mark_can_finish_an_activity(): void
    {
        [$student, $other] = [$this->person('student'), $this->person('student')];
        $activity = $this->assignment('graded');
        $item = GradeBook::itemFor($activity);

        GradeBook::record($item, $student, 10);
        $this->assertTrue($this->isDone($activity, $student));
        $this->assertFalse($this->isDone($activity, $other));

        GradeBook::updateItem($item->fresh(), ['is_visible' => false]);
        $this->assertFalse($this->isDone($activity, $student));
        GradeBook::updateItem($item->fresh(), ['is_visible' => true]);
        $this->assertTrue($this->isDone($activity, $student));

        GradeBook::flag($item->fresh(), $student, ['is_hidden' => true]);
        $this->assertFalse($this->isDone($activity, $student));
        GradeBook::flag($item->fresh(), $student, ['is_hidden' => false]);
        $this->assertTrue($this->isDone($activity, $student));

        GradeBook::record($item->fresh(), $student, null, marker: $this->person('teacher'));
        $this->assertFalse($this->isDone($activity, $student));
    }

    public function test_marks_already_given_count_when_the_rule_becomes_receive_a_grade(): void
    {
        [$student, $other] = [$this->person('student'), $this->person('student')];
        $activity = $this->assignment('manual');
        GradeBook::record(GradeBook::itemFor($activity), $student, 10);
        Completion::record($activity, $other, 'manual');

        Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $activity])
            ->assertSee('Receive a grade')->set('completion_rule', 'graded')->call('save')->assertHasNoErrors();

        $this->assertTrue($this->isDone($activity, $student));
        $this->assertFalse($this->isDone($activity, $other));
    }

    public function test_only_types_with_marks_offer_receive_a_grade(): void
    {
        $this->assertContains('graded', ActivityTypes::get('quiz')->completionChoices());
        $this->assertNotContains('graded', ActivityTypes::get('page')->completionChoices());

        Livewire::actingAs($this->person('teacher'))->test(EditActivity::class, ['activity' => $this->page('none')])
            ->assertDontSee('Receive a grade')->set('completion_rule', 'graded')->call('save')->assertHasErrors('completion_rule');
        $this->assertSame(CompletionRule::None, Activity::sole()->completion_rule);
    }
}
