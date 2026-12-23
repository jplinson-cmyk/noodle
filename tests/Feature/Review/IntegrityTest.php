<?php

namespace Tests\Feature\Review;

use App\Assignments\Submissions;
use App\Completion\Completion;
use App\Enums\AttemptStatus;
use App\Enums\CourseRole;
use App\Forums\Discussions;
use App\Grades\GradeBook;
use App\Livewire\Content\ActivityPage;
use App\Livewire\Content\EditActivity;
use App\Livewire\Grades\CourseGrades;
use App\Livewire\Quizzes\Authoring\MarkAttempt;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Question;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Quizzes\Attempts;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Livewire\Livewire;
use Tests\TestCase;

class IntegrityTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $teacher;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->course = Course::factory()->create();
        $this->teacher = User::factory()->enrolledIn($this->course, CourseRole::Teacher)->create();
        $this->student = User::factory()->enrolledIn($this->course)->create();
    }

    public function test_unmarked_work_stops_counting_when_the_rule_becomes_passed(): void
    {
        $assignment = Activity::factory()->for($this->course)->assignment()->create(['completion_rule' => 'submitted']);
        $this->handIn($assignment);
        $this->assertDone($assignment);
        $this->assertNotNull($this->enrolment()->completed_at);

        $this->changeRule($assignment, 'passed', ['settings.pass_points' => '50']);

        $this->assertNotDone($assignment);
        $this->assertNull($this->enrolment()->completed_at, 'The course still counts as finished.');
        $this->assertSame(['completed' => 0, 'tracked' => 1], Completion::progress($this->course, $this->student));
    }

    public function test_a_quiz_waiting_for_an_essay_mark_stops_counting_when_the_rule_becomes_passed(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create(['completion_rule' => 'submitted']);
        $this->answerEssay($quiz);
        $this->assertDone($quiz);

        $this->changeRule($quiz, 'passed', ['settings.pass_points' => '50']);

        $this->assertNotDone($quiz);
    }

    public function test_submitted_work_is_not_a_tick_when_the_rule_becomes_manual(): void
    {
        $assignment = Activity::factory()->for($this->course)->assignment()->create(['completion_rule' => 'submitted']);
        $this->handIn($assignment);

        $this->changeRule($assignment, 'manual');

        $this->assertNotDone($assignment);
    }

    public function test_a_view_is_not_a_tick_when_the_rule_becomes_manual(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create(['completion_rule' => 'viewed']);
        Livewire::actingAs($this->student)->test(ActivityPage::class, ['activity' => $page]);
        $this->assertDone($page);

        $this->changeRule($page, 'manual');

        $this->assertNotDone($page);
    }

    public function test_posts_already_made_count_when_a_forum_starts_asking_for_one(): void
    {
        $forum = Activity::factory()->for($this->course)->forum()->create();
        Discussions::start($forum, $this->student, 'Hello', 'First post.');
        $this->assertNotDone($forum);

        $this->changeRule($forum, 'submitted');

        $this->assertDone($forum);
    }

    /** Guards the fix: ticks survive edits that leave the rule alone. */
    public function test_a_tick_survives_an_edit_that_keeps_the_rule(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create(['completion_rule' => 'manual']);
        Completion::record($page, $this->student, 'manual');

        $this->changeRule($page, 'manual', ['title' => 'New title']);

        $this->assertDone($page);
    }

    public function test_an_essay_marked_after_giving_zeros_reaches_the_gradebook(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $attempt = $this->answerEssay($quiz);
        $this->giveZeros($quiz);

        $this->markEssay($attempt, '1');

        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->assertSame('100.00', $this->student->grades()->sole()->points);
    }

    public function test_a_quiz_taken_after_giving_zeros_reaches_the_gradebook(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();
        $question = Question::factory()->inQuiz($quiz)->create();
        $this->giveZeros($quiz);

        $attempt = Attempts::start($quiz, $this->student->fresh());
        Attempts::save($attempt->answers()->where('question_id', $question->id)->sole(), ['selected' => ['a1']]);
        Attempts::submit($attempt);

        $this->assertSame('100.00', $this->student->grades()->sole()->points);
    }

    /** @param  array<string, mixed>  $fields */
    private function changeRule(Activity $activity, string $rule, array $fields = []): void
    {
        Livewire::actingAs($this->teacher->fresh())->test(EditActivity::class, ['activity' => $activity->fresh()])
            ->set(['completion_rule' => $rule] + $fields)
            ->call('save')
            ->assertHasNoErrors();

        $this->assertSame($rule, $activity->fresh()->completion_rule->value);
    }

    private function handIn(Activity $assignment): void
    {
        $this->assertTrue(Submissions::submit(Submissions::saveDraft($assignment, $this->student->fresh(), 'My work.')));
    }

    private function answerEssay(Activity $quiz): QuizAttempt
    {
        $question = Question::factory()->essay()->inQuiz($quiz)->create();
        $attempt = Attempts::start($quiz, $this->student->fresh());
        Attempts::save($attempt->answers()->where('question_id', $question->id)->sole(), ['text' => 'The axis is tilted.']);
        Attempts::submit($attempt);
        $this->assertSame(AttemptStatus::Submitted, $attempt->fresh()->status);

        return $attempt;
    }

    private function giveZeros(Activity $quiz): void
    {
        Livewire::actingAs($this->teacher->fresh())->test(CourseGrades::class, ['course' => $this->course])
            ->call('fillZeros', GradeBook::itemFor($quiz)->id);

        $this->assertSame('0.00', $this->student->grades()->sole()->points);
    }

    private function markEssay(QuizAttempt $attempt, string $points): void
    {
        Livewire::actingAs($this->teacher->fresh())->test(MarkAttempt::class, ['attempt' => $attempt->fresh()])
            ->set('marks.'.$attempt->answers()->sole()->id.'.points', $points)
            ->call('save')
            ->assertHasNoErrors()
            ->assertSet('status', 'Marks saved. This attempt is fully marked.');
    }

    private function enrolment(): Enrolment
    {
        return Enrolment::where('user_id', $this->student->id)->sole();
    }

    private function assertDone(Activity $activity): void
    {
        $this->assertTrue($activity->completions()->whereBelongsTo($this->student)->exists(), 'The student should count as done.');
    }

    private function assertNotDone(Activity $activity): void
    {
        $this->assertFalse($activity->completions()->whereBelongsTo($this->student)->exists(), 'The student should not count as done.');
    }
}
