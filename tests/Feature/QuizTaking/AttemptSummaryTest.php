<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\AttemptStatus;
use App\Enums\CourseRole;
use App\Livewire\Quizzes\Taking\AttemptSummary;
use App\Livewire\Quizzes\Taking\TakeQuiz;
use App\Models\QuizAttempt;
use App\Quizzes\Attempts;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class AttemptSummaryTest extends QuizTakingTestCase
{
    public function test_it_lists_every_question_with_its_status(): void
    {
        $attempt = $this->start($this->quiz(pages: true));
        Attempts::save($this->answer($attempt, 'numeric'), ['text' => '3']);
        Attempts::flag($this->answer($attempt, 'numeric'), true);

        Livewire::actingAs($this->student)->test(TakeQuiz::class, ['attempt' => $attempt])
            ->call('finish')->assertRedirect(route('quizzes.summary', $attempt));

        $page = $this->actingAs($this->student)->get(route('quizzes.summary', $attempt))
            ->assertOk()
            ->assertSee('Summary of attempt')
            ->assertSee('3 questions have no answer yet.')
            ->assertSeeInOrder(['Not yet answered', 'Flagged', 'Answer saved'])
            ->assertSee(route('quizzes.attempt', ['attempt' => $attempt, 'page' => 4]), false)
            ->assertSee('Return to attempt')
            ->assertSee('Submit all and finish');
        $this->assertNoSecrets($page->getContent());
    }

    public function test_submitting_ends_the_attempt(): void
    {
        $attempt = $this->start($this->quiz());
        $this->answerAll($attempt);

        $this->summary($attempt)->assertDontSee('no answer yet')->call('submit')->assertRedirect(route('quizzes.review', $attempt));
        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
    }

    public function test_in_sequential_navigation_there_are_no_links_back_to_questions(): void
    {
        $attempt = $this->start($this->quiz(['navigation' => 'sequential'], pages: true));

        $this->summary($attempt)->assertDontSee('?page=', false)->assertSee('Return to attempt');
    }

    public function test_in_the_grace_period_only_submitting_is_left(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10, 'time_expiry_action' => 'grace', 'grace_seconds' => 600]));
        $answer = $this->answer($attempt, 'single_choice');
        $open = Livewire::actingAs($this->student)->test(TakeQuiz::class, ['attempt' => $attempt]);

        $this->travel(11)->minutes();
        $open->set("responses.{$answer->id}", 'a1')->assertRedirect(route('quizzes.summary', $attempt));
        $this->assertNull($answer->fresh()->response);
        $this->actingAs($this->student)->get(route('quizzes.attempt', $attempt))->assertRedirect(route('quizzes.summary', $attempt));

        $this->summary($attempt)->assertSee('Your time is up')->assertDontSee('Return to attempt')->call('submit');
        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
    }

    public function test_after_the_grace_period_the_attempt_does_not_count(): void
    {
        $attempt = $this->start($quiz = $this->quiz(['time_limit_minutes' => 10, 'time_expiry_action' => 'grace', 'grace_seconds' => 60]));
        $page = $this->summary($attempt);

        $this->travel(12)->minutes();
        $page->call('submit')->assertRedirect(route('activities.show', $quiz));
        $this->assertSame(AttemptStatus::Abandoned, $attempt->fresh()->status);
    }

    public function test_the_countdown_submits_only_when_time_is_really_up(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10]));

        $this->summary($attempt)->call('timeUp')->assertRedirect(route('quizzes.attempt', $attempt));
        $this->assertSame(AttemptStatus::InProgress, $attempt->fresh()->status);

        $this->travel(598)->seconds();
        $this->summary($attempt)->call('timeUp')->assertRedirect(route('quizzes.review', $attempt));
        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
    }

    public function test_only_its_student_sees_it(): void
    {
        $attempt = $this->start($this->quiz());

        $this->actingAs($this->member(CourseRole::Student))->get(route('quizzes.summary', $attempt))->assertNotFound();
        $this->summary($attempt)->assertOk();
        Livewire::actingAs($this->member(CourseRole::Teacher))->test(AttemptSummary::class, ['attempt' => $attempt])->assertForbidden();
    }

    private function summary(QuizAttempt $attempt): Testable
    {
        return Livewire::actingAs($this->student)->test(AttemptSummary::class, ['attempt' => $attempt->fresh()]);
    }
}
