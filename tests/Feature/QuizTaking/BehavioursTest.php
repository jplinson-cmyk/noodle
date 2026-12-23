<?php

namespace Tests\Feature\QuizTaking;

use App\Livewire\Quizzes\Taking\TakeQuiz;
use App\Models\Question;
use App\Models\QuizAttempt;
use App\Quizzes\Attempts;
use App\Quizzes\ReviewOptions;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

/** "How questions behave": when a question is marked, and what each try costs. */
class BehavioursTest extends QuizTakingTestCase
{
    public function test_deferred_feedback_has_no_check_button(): void
    {
        $attempt = $this->start($this->quiz());
        $answer = $this->answer($attempt, 'single_choice');
        Attempts::save($answer, ['selected' => ['a1']]);

        $this->take($attempt)->assertDontSee('Check question')->call('check', $answer->id)->assertForbidden();
        $this->assertNull($answer->fresh()->state);
    }

    public function test_immediate_feedback_locks_the_question_after_one_check(): void
    {
        $attempt = $this->attempt('immediate');
        $answer = $this->answer($attempt, 'single_choice');

        $component = $this->take($attempt)
            ->call('check', $answer->id)->assertHasErrors("responses.{$answer->id}") // nothing to check yet
            ->set("responses.{$answer->id}", 'a2')->assertDontSee('KEY-FEEDBACK')
            ->call('check', $answer->id)->assertHasNoErrors()
            ->assertSee('Incorrect')->assertSee('KEY-FEEDBACK')->assertSee('0.00 out of 1.00');

        $component->set("responses.{$answer->id}", 'a1');
        $this->assertSame(['selected' => ['a2']], $answer->fresh()->response);

        Attempts::submit($attempt->fresh());
        $this->assertEquals(0, $answer->fresh()->points);
    }

    public function test_what_a_check_shows_follows_the_first_column_of_the_grid(): void
    {
        $attempt = $this->attempt('immediate', []);
        $answer = $this->answer($attempt, 'single_choice');

        $component = $this->take($attempt)->set("responses.{$answer->id}", 'a2')->call('check', $answer->id)
            ->assertSee('Your answer is checked')
            ->assertDontSee('Incorrect')->assertDontSee('KEY-FEEDBACK')->assertDontSee('0.00 out of 1.00');
        $this->assertNoSecrets($this->payload($component));
    }

    public function test_adaptive_mode_keeps_the_best_try_after_penalties(): void
    {
        $attempt = $this->attempt('adaptive');
        $answer = $this->answer($attempt, 'single_choice');

        $this->take($attempt)
            ->set("responses.{$answer->id}", 'a2')->call('check', $answer->id)->assertSee('Incorrect')
            ->call('check', $answer->id) // the same answer again costs nothing
            ->set("responses.{$answer->id}", 'a3')->call('check', $answer->id)
            ->set("responses.{$answer->id}", 'a1')->call('check', $answer->id)->assertSee('Correct')->assertSee('0.80 out of 1.00');

        $this->assertCount(3, $answer->fresh()->tries);
        Attempts::submit($attempt->fresh());
        $this->assertEquals(0.8, $answer->fresh()->points);
    }

    public function test_adaptive_mode_without_penalties_gives_full_marks(): void
    {
        $attempt = $this->attempt('adaptive_no_penalty');
        $answer = $this->answer($attempt, 'single_choice');

        $this->take($attempt)
            ->set("responses.{$answer->id}", 'a2')->call('check', $answer->id)
            ->set("responses.{$answer->id}", 'a1'); // the last answer counts even without a check

        Attempts::submit($attempt->fresh());
        $this->assertEquals(1, $answer->fresh()->points);
    }

    public function test_interactive_questions_give_hints_and_as_many_tries_as_hints_plus_one(): void
    {
        $attempt = $this->attempt('interactive');
        $answer = $this->answer($attempt, 'single_choice');

        $component = $this->take($attempt)
            ->assertDontSee('FIRST-HINT')
            ->set("responses.{$answer->id}", 'a2')->call('check', $answer->id)
            ->assertSee('FIRST-HINT')->assertDontSee('SECOND-HINT')->assertSee('Try again');

        // Locked until "Try again".
        $component->set("responses.{$answer->id}", 'a1');
        $this->assertSame(['selected' => ['a2']], $answer->fresh()->response);

        $component->call('tryAgain', $answer->id)->assertDontSee('FIRST-HINT')
            ->set("responses.{$answer->id}", 'a3')->call('check', $answer->id)->assertSee('SECOND-HINT')
            ->call('tryAgain', $answer->id)
            ->set("responses.{$answer->id}", 'a1')->call('check', $answer->id)->assertSee('Correct')->assertDontSee('Try again');

        Attempts::submit($attempt->fresh());
        $this->assertEquals(0.8, $answer->fresh()->points);
        $this->assertSame('correct', $answer->fresh()->state); // right in the end, though it earns less
    }

    public function test_the_last_try_of_an_interactive_question_closes_it(): void
    {
        $attempt = $this->attempt('interactive');
        $answer = $this->answer($attempt, 'single_choice');
        $component = $this->take($attempt);

        foreach (['a2', 'a3', 'a2'] as $try => $choice) {
            $component->set("responses.{$answer->id}", $choice)->call('check', $answer->id);
            $try < 2 && $component->call('tryAgain', $answer->id);
        }

        $this->assertSame('incorrect', $answer->fresh()->state);
        $component->assertDontSee('Try again');
        $this->take($attempt)->call('tryAgain', $answer->id)->assertForbidden();
    }

    public function test_an_essay_cannot_be_checked(): void
    {
        $quiz = $this->quiz(['behaviour' => 'immediate'], [], essay: true);
        $attempt = $this->start($quiz);
        $essay = $this->answer($attempt, 'essay');
        Attempts::save($essay, ['text' => 'My words']);

        $this->take($attempt)->call('check', $essay->id)->assertForbidden();
    }

    /**
     * One single choice question with a penalty of 10% and two hints. a1 is right.
     *
     * @param  list<string>|null  $during  what shows during the attempt, by default everything
     */
    private function attempt(string $behaviour, ?array $during = null): QuizAttempt
    {
        $quiz = $this->quiz(['behaviour' => $behaviour, 'review' => $this->grid($during ?? ReviewOptions::WHAT, ['during'])]);
        $quiz->slots()->delete();
        Question::factory()->version(['general_feedback' => 'EXPLANATION-SECRET', 'answer_key' => [
            'correct' => ['a1'], 'penalty' => 10, 'feedback' => ['a2' => 'KEY-FEEDBACK'],
            'hints' => [['text' => 'FIRST-HINT', 'clear' => false, 'count' => false], ['text' => 'SECOND-HINT', 'clear' => true, 'count' => true]],
        ]])->inQuiz($quiz)->create();

        return $this->start($quiz->fresh());
    }

    private function take(QuizAttempt $attempt): Testable
    {
        return Livewire::actingAs($this->student)->test(TakeQuiz::class, ['attempt' => $attempt->fresh()]);
    }
}
