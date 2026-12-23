<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\AttemptStatus;
use App\Livewire\Quizzes\Taking\QuizHome;
use App\Models\Activity;
use App\Models\QuizAttempt;
use App\Models\QuizOverride;
use App\Quizzes\Attempts;
use App\Quizzes\QuizType;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class QuizHomeTest extends QuizTakingTestCase
{
    public function test_it_is_the_component_the_quiz_type_names(): void
    {
        Livewire::actingAs($this->student)
            ->test(app(QuizType::class)->component(), ['activity' => $this->quiz()])
            ->assertOk()
            ->assertSee('Attempt quiz');
    }

    public function test_the_activity_page_shows_it(): void
    {
        $this->actingAs($this->student)->get(route('activities.show', $this->quiz()))->assertOk()->assertSee('Attempt quiz');
    }

    public function test_it_shows_the_rules_before_starting(): void
    {
        $this->home($this->quiz(['time_limit_minutes' => 30, 'max_attempts' => 3], ['closes_at' => now()->addWeek()]))
            ->assertSee('Attempts allowed: 3')
            ->assertSee('Time limit: 30 minutes')
            ->assertSee('Grading method: Highest grade')
            ->assertSee('cannot be paused')
            ->assertSee('Start attempt')
            ->assertSee('Attempt quiz');
    }

    public function test_starting_opens_the_attempt(): void
    {
        $component = $this->home($this->quiz())->call('start');

        $component->assertRedirect(route('quizzes.attempt', QuizAttempt::sole()));
    }

    public function test_an_open_attempt_is_continued_not_started_again(): void
    {
        $quiz = $this->quiz();
        $attempt = $this->start($quiz);

        $this->home($quiz)
            ->assertSee('Continue your attempt')
            ->assertSee(route('quizzes.attempt', $attempt))
            ->assertDontSee('Attempt quiz')
            ->call('start')->assertRedirect(route('quizzes.attempt', $attempt));

        $this->assertSame(1, QuizAttempt::count());
    }

    public function test_opening_the_quiz_submits_an_attempt_whose_time_is_up(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10]);
        $attempt = $this->start($quiz);
        $this->travel(11)->minutes();

        $this->home($quiz)->assertSee('No more attempts are allowed.')->assertSee('0.00 / 4.00');
        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
    }

    public function test_past_results_follow_marking_and_release(): void
    {
        $quiz = $this->quiz(['max_attempts' => 3], [], essay: true);
        Attempts::submit($this->start($quiz));
        $second = $this->start($quiz);
        $this->answerAll($second);
        Attempts::submit($second);

        $this->home($quiz)
            ->assertSee('0.00 / 5.00')
            ->assertSee('Not yet graded')
            ->assertSee('Highest grade: 0.00 / 100.00')
            ->assertSee(route('quizzes.review', $second))
            ->assertSee('Re-attempt quiz');

        $quiz->gradeItem->update(['is_visible' => false]);

        $this->home($quiz->fresh())
            ->assertDontSee('0.00 / 5.00')
            ->assertDontSee('Highest grade: 0')
            ->assertSee('Not available')
            ->assertDontSee(route('quizzes.review', $second));
    }

    public function test_another_students_attempts_are_not_listed(): void
    {
        $quiz = $this->quiz();
        $other = $this->start($quiz, $this->person('student'));
        Attempts::submit($other);

        $this->home($quiz)->assertSee('Attempt quiz')->assertDontSee('Your attempts');
    }

    public function test_a_used_up_quiz_cannot_be_started_by_calling_the_action(): void
    {
        $quiz = $this->quiz();
        Attempts::submit($this->start($quiz));

        $this->home($quiz)->assertSee('No more attempts are allowed.')->call('start')->assertForbidden();
        $this->assertSame(1, QuizAttempt::count());
    }

    public function test_a_closed_quiz_can_be_seen_but_not_started(): void
    {
        $quiz = $this->quiz([], ['closes_at' => now()->subHour()]);

        $this->home($quiz)->assertOk()->assertDontSee('Attempt quiz')->call('start')->assertForbidden();
    }

    /** @return array<string, array{0: string}> */
    public static function staff(): array
    {
        return ['teacher' => ['teacher'], 'assistant' => ['assistant'], 'manager' => ['manager'], 'admin' => ['admin']];
    }

    #[DataProvider('staff')]
    public function test_staff_see_the_rules_but_cannot_start(string $who): void
    {
        Livewire::actingAs($this->person($who))->test(QuizHome::class, ['activity' => $this->quiz()])
            ->assertSee('Attempts: 0')
            ->assertDontSee('Attempt quiz')
            ->call('start')->assertForbidden();

        $this->assertSame(0, QuizAttempt::count());
    }

    public function test_staff_are_told_when_a_check_would_show_students_nothing(): void
    {
        $warning = 'Students can check an answer but see no result';
        $home = fn (array $settings, string $who = 'teacher') => Livewire::actingAs($this->person($who))->test(QuizHome::class, ['activity' => $this->quiz($settings)]);

        $home(['behaviour' => 'immediate'])->assertSee($warning);
        $home(['behaviour' => 'immediate'], 'student')->assertDontSee($warning);
        $home(['behaviour' => 'immediate', 'review' => $this->grid(['attempt', 'correct'], ['during'])])->assertDontSee($warning);
        $home(['behaviour' => 'deferred'])->assertDontSee($warning);
    }

    public function test_outsiders_and_hidden_quizzes_get_not_found(): void
    {
        Livewire::actingAs($this->person('outsider'))->test(QuizHome::class, ['activity' => $this->quiz()])->assertNotFound();
        $this->home($this->quiz([], ['is_visible' => false]))->assertNotFound();
    }

    public function test_a_password_is_asked_for_first(): void
    {
        $quiz = $this->quiz(['password' => 'open sesame']);

        $this->home($quiz)
            ->assertSee('Quiz password')
            ->set('password', 'guess')->call('start')->assertHasErrors('password')->assertSet('password', '')
            ->set('password', 'open sesame')->call('start')->assertHasNoErrors()->assertRedirect(route('quizzes.attempt', QuizAttempt::sole()));
    }

    public function test_personal_dates_show_and_a_late_student_is_told(): void
    {
        $quiz = $this->quiz([], ['due_at' => now()->subDay(), 'closes_at' => now()->addDay()]);
        $this->home($quiz)->assertSee('Overdue')->assertDontSee('Closes for you on');

        QuizOverride::factory()->for($quiz)->for($this->student)->create(['due_at' => now()->addHour(), 'closes_at' => now()->addDays(2)]);
        $this->home($quiz->fresh())->assertDontSee('Overdue')->assertSee('Due for you on')->assertSee('Closes for you on');
    }

    public function test_the_final_grade_follows_the_grading_method_and_brings_its_feedback(): void
    {
        $quiz = $this->quiz(['max_attempts' => null, 'grading_method' => 'average']);
        $quiz->quiz->feedbackBands()->createMany([['min_percent' => 75, 'text' => 'WELL-DONE'], ['min_percent' => 0, 'text' => 'HALF-WAY']]);
        $this->finished($quiz);
        Attempts::submit($this->start($quiz));

        $this->home($quiz->fresh())->assertSee('Average grade: 50.00 / 100.00')->assertSee('HALF-WAY')->assertDontSee('WELL-DONE');
    }

    public function test_an_attempt_that_ran_out_says_it_was_never_submitted(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 5, 'time_expiry_action' => 'abandon', 'max_attempts' => 2]);
        $this->start($quiz);
        $this->travel(6)->minutes();

        $this->home($quiz)->assertSee('Never submitted')->assertSee('Re-attempt quiz')->assertDontSee('Highest grade: ');
    }

    public function test_the_answer_key_is_not_in_the_payload(): void
    {
        $quiz = $this->quiz(['max_attempts' => 2, 'review' => $this->grid(['marks'])]);
        $attempt = $this->start($quiz);
        $this->answerAll($attempt);
        Attempts::submit($attempt);

        $this->assertNoSecrets($this->payload($this->home($quiz)));
    }

    private function home(Activity $quiz): Testable
    {
        return Livewire::actingAs($this->student)->test(QuizHome::class, ['activity' => $quiz]);
    }
}
