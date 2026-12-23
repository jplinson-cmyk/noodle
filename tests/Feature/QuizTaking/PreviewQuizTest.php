<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\CourseRole;
use App\Livewire\Quizzes\Taking\PreviewQuiz;
use App\Models\Activity;
use App\Models\Grade;
use App\Models\Question;
use App\Models\QuizAttempt;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class PreviewQuizTest extends QuizTakingTestCase
{
    /** @return array<string, array{0: string, 1: int}> */
    public static function people(): array
    {
        return [
            'teacher' => ['teacher', 200], 'assistant' => ['assistant', 200], 'admin' => ['admin', 200],
            'student' => ['student', 403], 'outsider' => ['outsider', 404],
        ];
    }

    #[DataProvider('people')]
    public function test_only_staff_preview_a_quiz(string $who, int $status): void
    {
        $quiz = $this->quiz([], ['opens_at' => $who === 'student' ? null : now()->addWeek()]);
        $this->actingAs($this->person($who))->get(route('quizzes.preview', $quiz))->assertStatus($status);

        if ($status !== 404) {
            $home = $this->get(route('activities.show', $quiz));
            $status === 200 ? $home->assertSee(route('quizzes.preview', $quiz)) : $home->assertDontSee('Preview quiz');
        }
    }

    public function test_a_preview_marks_the_answers_and_leaves_nothing_behind(): void
    {
        $preview = $this->preview($this->quiz([], [], essay: true));
        $this->assertNoSecrets($this->payload($preview));

        $preview->assertSee('Which planet')->assertSee('Not yet answered')
            ->set('responses.1', 'a1')->assertSee('Answer saved')
            ->set('responses.3', 'wrong')->call('finish')
            ->assertSee('Marks: 1.00 / 5.00')->assertSee('Mark 1.00 out of 1.00')->assertSee('EXPLANATION-SECRET')->assertSee('ACCEPTED-SECRET')
            ->call('restart')->assertSet('responses.1', null)->assertDontSee('EXPLANATION-SECRET');

        $this->assertSame([0, 0], [QuizAttempt::count(), Grade::count()]);
    }

    public function test_it_goes_page_by_page_and_back_to_an_answer_that_cannot_be_read(): void
    {
        $this->preview($this->quiz(pages: true))
            ->assertSee('Which planet')->assertDontSee('What is pi')
            ->call('goTo', 4)->assertSee('What is pi')->set('responses.4', 'three')
            ->call('goTo', 1)->call('finish')
            ->assertSet('finished', false)->assertSet('page', 4)->assertHasErrors('responses.4')
            ->set('responses.4', '3')->call('finish')->assertSet('finished', true)->assertHasNoErrors();
    }

    public function test_an_older_preview_asks_to_be_loaded_again(): void
    {
        $quiz = $this->quiz();
        $first = $this->preview($quiz);
        $this->preview($quiz);

        $first->call('finish')->assertStatus(419);
    }

    public function test_text_between_questions_and_menus_can_be_previewed(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();

        foreach (['description', 'trueFalse', 'matching'] as $type) {
            Question::factory()->{$type}()->inQuiz($quiz)->create();
        }

        $this->preview($quiz->fresh())->assertSee('Information')->call('finish')->assertSet('finished', true)->assertSee('Marks: 0.00 / 2.00');
    }

    public function test_a_quiz_without_questions_has_no_preview(): void
    {
        $empty = Activity::factory()->for($this->course)->quiz()->create();

        $this->actingAs($this->member(CourseRole::Teacher))->get(route('quizzes.preview', $empty))->assertNotFound();
        $this->get(route('activities.show', $empty))->assertOk()->assertDontSee('Preview quiz');
    }

    private function preview(Activity $quiz): Testable
    {
        return Livewire::actingAs($this->member(CourseRole::Teacher))->test(PreviewQuiz::class, ['activity' => $quiz]);
    }
}
