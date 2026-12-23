<?php

namespace Tests\Feature\Teamwork;

use App\Enums\WorkshopPhase;
use App\Grades\GradeBook;
use App\Livewire\Workshop\Assess;
use App\Livewire\Workshop\SubmissionPage;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\User;
use App\Notifications\Grades\MarkReleased;
use App\Workshop\Allocation;
use App\Workshop\Grading;
use App\Workshop\WorkshopType;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Livewire\Livewire;

class WorkshopGradingTest extends WorkshopTestCase
{
    public function test_accumulative_grades_count_by_weight(): void
    {
        $workshop = $this->workshop();
        $workshop->criteria[1]->update(['max_points' => 5, 'weight' => 3]);

        // (1 x 10/10 + 3 x 2/5) / 4
        $this->assertSame('55.00', $this->assess($this->submit($this->student), $this->classmate, [10, 2])->percent);
    }

    public function test_the_number_of_mistakes_decides(): void
    {
        $workshop = $this->workshop(['strategy' => 'errors']);
        $workshop->criteria[1]->update(['weight' => 2]);
        $workshop->update(['error_grades' => [1 => 70, 3 => 10]]);
        $submission = $this->submit($this->student);

        $this->assertSame('100.00', $this->assess($submission, $this->classmate, [1, 1])->percent);
        $this->assertSame('70.00', $this->assess($submission, $this->classmate, [0, 1])->percent);
        $this->assertSame('70.00', $this->assess($submission, $this->classmate, [1, 0])->percent, 'Two mistakes are not in the table, so the nearest lower one counts.');
        $this->assertSame('10.00', $this->assess($submission, $this->classmate, [0, 0])->percent);
    }

    public function test_comments_give_the_full_grade_and_must_be_written(): void
    {
        $this->workshop(['strategy' => 'comments', 'feedback_mode' => 'required']);
        $submission = $this->submit($this->student);
        $this->phase(WorkshopPhase::Assessment);
        [$first, $second] = $this->activity->workshop->criteria->modelKeys();

        Livewire::actingAs($this->teacher)->test(Assess::class, ['activity' => $this->activity, 'submissionId' => $submission->id])
            ->set("answers.$first.comment", 'Fine')->call('save', 'stay')->assertHasErrors(["answers.$second.comment", 'feedback'])->assertSee('Fill in the comment for criterion 2.')
            ->set("answers.$second.comment", 'Also fine')->set('feedback', 'Good')->call('save', 'stay')->assertHasNoErrors()->assertNoRedirect();

        $this->assertSame('100.00', $submission->assessments()->sole()->percent);
    }

    public function test_a_rubric_starts_counting_at_its_lowest_level(): void
    {
        $workshop = $this->workshop(['strategy' => 'rubric']);
        foreach ($workshop->criteria as $criterion) {
            $criterion->levels()->createMany([['definition' => 'Poor', 'points' => 1], ['definition' => 'Fair', 'points' => 2], ['definition' => 'Good', 'points' => 5]]);
        }
        $submission = $this->submit($this->student);
        $this->phase(WorkshopPhase::Assessment);
        [$first, $second] = $this->activity->workshop->criteria()->with('levels')->get()->all();

        Livewire::actingAs($this->teacher)->test(Assess::class, ['activity' => $this->activity, 'submissionId' => $submission->id])
            ->assertSee('Fair')
            ->set("answers.$first->id.level", (string) $second->levels[0]->id)->set("answers.$second->id.level", (string) $second->levels[2]->id)
            ->call('save')->assertHasErrors("answers.$first->id.level")
            ->set("answers.$first->id.level", (string) $first->levels[1]->id)->call('save')->assertHasNoErrors();

        // (1 + 4) of (4 + 4)
        $this->assertSame('62.50', $submission->assessments()->sole()->percent);
    }

    public function test_the_average_uses_weights_and_the_best_assessment_sets_the_standard(): void
    {
        $this->workshop();
        $third = $this->member('Cara Third');
        $submission = $this->submit($this->student);
        $this->assess($submission, $this->classmate, [8, 8]);
        $this->assess($submission, $third, [2, 2]);
        $this->assess($submission, $this->teacher, [8, 6])->update(['weight' => 2]);

        Grading::calculate($this->fresh());

        // (80 + 20 + 2 x 70) / 4
        $this->assertSame('60.00', $submission->fresh()->percent);
        $quality = $submission->assessments()->get()->pluck('quality_percent', 'user_id');
        $this->assertSame('100.00', $quality[$this->teacher->id]);
        $this->assertSame('90.00', $quality[$this->classmate->id]);
        $this->assertSame('50.00', $quality[$third->id]);

        $this->activity->workshop->update(['strictness' => 5]);
        Grading::calculate($this->fresh());
        $quality = $submission->assessments()->get()->pluck('quality_percent', 'user_id');
        $this->assertSame('80.00', $quality[$this->classmate->id]);
        $this->assertSame('0.00', $quality[$third->id]);
    }

    public function test_two_assessments_are_equally_good(): void
    {
        $this->workshop();
        $submission = $this->submit($this->student);
        $this->assess($submission, $this->classmate, [9, 9]);
        $this->assess($submission, $this->member('Cara Third'), [3, 3]);

        Grading::calculate($this->fresh());

        $this->assertSame(['100.00', '100.00'], $submission->assessments()->get()->pluck('quality_percent')->all());
    }

    public function test_closing_sends_both_grades_and_tells_each_person_once(): void
    {
        Notification::fake();
        $this->actingAs($this->teacher);
        $workshop = $this->workshop();
        $nobody = $this->member('Dan Fourth');
        $mine = $this->submit($this->student);
        $theirs = $this->submit($this->classmate);
        $this->assess($mine, $this->classmate, [10, 8]);
        $this->assess($theirs, $this->teacher, [5, 5]);
        Allocation::add($theirs, $this->student); // never done

        $this->phase(WorkshopPhase::Closed);

        $this->assertSame(72.0, $this->mark($this->activity->gradeItem, $this->student));
        $this->assertSame(40.0, $this->mark($this->activity->gradeItem, $this->classmate));
        $this->assertSame(0.0, $this->mark($workshop->assessmentItem, $this->student));
        $this->assertSame(20.0, $this->mark($workshop->assessmentItem, $this->classmate));
        $this->assertDatabaseMissing('grades', ['user_id' => $nobody->id]);
        Notification::assertSentToTimes($this->student, MarkReleased::class, 2);

        // A new maximum moves the marks along.
        $type = new WorkshopType;
        $type->save($this->activity->fresh(), ['submission_points' => '100'] + $type->load($this->activity->fresh()));
        $this->assertSame(90.0, $this->mark($this->activity->gradeItem, $this->student));
        Notification::assertSentToTimes($this->student, MarkReleased::class, 3);
    }

    public function test_the_pass_mark_can_finish_the_activity(): void
    {
        $this->workshop(['pass_points' => '40'], ['completion_rule' => 'passed']);
        $this->assess($this->submit($this->student), $this->classmate, [6, 6]);
        $this->assess($this->submit($this->classmate), $this->student, [2, 2]);

        $this->phase(WorkshopPhase::Closed);

        $this->assertSame([$this->student->id], $this->activity->completions()->pluck('user_id')->all());
    }

    public function test_staff_correct_the_grade_for_assessing_and_its_weight(): void
    {
        $workshop = $this->workshop();
        $submission = $this->submit($this->student);
        $this->assess($submission, $this->teacher, [5, 5]);
        $one = $this->assess($submission, $this->classmate, [10, 10]);
        $this->phase(WorkshopPhase::Evaluation);

        Livewire::actingAs($this->teacher)->test(SubmissionPage::class, ['activity' => $this->activity, 'submissionId' => $submission->id])
            ->set("reviews.$one->id.weight", 17)->call('saveReview', $one->id)->assertHasErrors("reviews.$one->id.weight")
            ->set("reviews.$one->id.weight", 0)->set("reviews.$one->id.grade", '15')->set("reviews.$one->id.feedback", 'Too kind')
            ->call('saveReview', $one->id)->assertHasNoErrors();

        $this->assertSame('50.00', $submission->fresh()->percent);
        $this->phase(WorkshopPhase::Closed);
        $this->assertSame(15.0, $this->mark($workshop->assessmentItem, $this->classmate));
        $this->actingAs($this->classmate)->get(route('workshops.assess', [$this->activity, $submission->id]))->assertSee('Too kind')->assertSee('15 of 20');
    }

    public function test_a_mark_typed_in_the_gradebook_stays(): void
    {
        $this->workshop();
        $this->assess($this->submit($this->student), $this->classmate, [6, 6]);
        GradeBook::record($this->activity->gradeItem, $this->student, 77, null, $this->teacher, 'gradebook');

        $this->phase(WorkshopPhase::Closed);

        $this->assertSame(77.0, $this->mark($this->activity->gradeItem, $this->student));
    }

    public function test_grades_hidden_in_the_gradebook_are_hidden_here_too(): void
    {
        $workshop = $this->workshop();
        $submission = $this->submit($this->student);
        $this->assess($submission, $this->classmate, [9, 9])->update(['feedback' => 'Lovely words', 'reviewer_feedback' => 'Fair view']);
        $this->phase(WorkshopPhase::Closed);
        $author = fn () => $this->actingAs($this->student)->get(route('workshops.submission', [$this->activity, $submission->id]))->assertOk();
        $assessor = fn () => $this->actingAs($this->classmate)->get(route('workshops.assess', [$this->activity, $submission->id]))->assertOk();

        $author()->assertSee('72 of 80')->assertSee('Lovely words');
        $assessor()->assertSee('20 of 20')->assertSee('Fair view');

        GradeBook::hide($this->activity->gradeItem);
        GradeBook::hide($workshop->assessmentItem);
        $author()->assertDontSee('72 of 80')->assertDontSee('Lovely words')->assertSee('not visible at the moment');
        $assessor()->assertDontSee('20 of 20')->assertDontSee('Fair view');

        // Saving the settings does not show them again.
        $type = new WorkshopType;
        $type->save($this->activity->fresh(), $type->load($this->activity->fresh()));
        $author()->assertDontSee('Lovely words');

        GradeBook::hide($this->activity->fresh()->gradeItem, false);
        $author()->assertSee('Lovely words');
        GradeBook::flag($this->activity->fresh()->gradeItem, $this->student, ['is_hidden' => true]);
        $author()->assertDontSee('Lovely words');
    }

    public function test_sending_grades_again_costs_nothing_for_each_student(): void
    {
        $workshop = $this->workshop();
        $queries = function () use ($workshop): int {
            DB::enableQueryLog();
            DB::flushQueryLog();
            Grading::send($workshop->fresh());

            return count(DB::getQueryLog());
        };
        $this->assess($this->submit($this->student), $this->classmate, [5, 5]);
        $queries();
        $few = $queries();

        foreach (range(1, 6) as $n) {
            $this->member("Idle $n");
            $this->assess($this->submit($this->member("Busy $n")), $this->classmate, [5, 5]);
        }

        $queries();
        $this->assertSame($few, $queries());
        $this->assertSame(7, $this->activity->gradeItem->grades()->count());
    }

    private function mark(GradeItem $item, User $student): float
    {
        return (float) Grade::where('grade_item_id', $item->id)->where('user_id', $student->id)->sole()->points;
    }
}
