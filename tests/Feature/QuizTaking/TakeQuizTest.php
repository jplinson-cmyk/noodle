<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\AttemptStatus;
use App\Enums\CourseRole;
use App\Livewire\Quizzes\Taking\TakeQuiz;
use App\Models\Question;
use App\Models\QuizAttempt;
use App\Quizzes\Attempts;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class TakeQuizTest extends QuizTakingTestCase
{
    public function test_the_page_shows_the_questions_and_the_saved_answers(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 30], [], essay: true));
        $short = $this->answer($attempt, 'short_answer');
        Attempts::save($short, ['text' => 'My earlier answer']);

        $this->actingAs($this->student)->get(route('quizzes.attempt', $attempt))
            ->assertOk()
            ->assertSee('Which planet is closest to the Sun?')
            ->assertSee('Mercury')
            ->assertSee('Time left')
            ->assertSee('role="timer"', false)
            ->assertSee('Quiz navigation')
            ->assertSeeInOrder(['Question 1', 'Not yet answered', 'Marked out of 1.00', 'Flag question'])
            ->assertSeeInOrder(['Question 3', 'Answer saved'])
            ->assertSee('Finish attempt ...')
            ->assertDontSee('Next page')
            ->assertDontSee('Previous page');

        // Reloading or changing device brings the same answers back.
        $this->take($attempt)->assertSet("responses.{$short->id}", 'My earlier answer');
    }

    public function test_the_answer_key_never_reaches_the_browser(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 30], [], essay: true));

        $page = $this->actingAs($this->student)->get(route('quizzes.attempt', $attempt))->assertOk()->getContent();
        $this->assertNoSecrets($page);

        // The full Livewire exchange (snapshot, effects, HTML) on load, then after a wrong, a right and a refused answer.
        $component = $this->take($attempt);
        $this->assertNoSecrets($this->payload($component));

        foreach (['single_choice' => 'a3', 'multiple_choice' => ['a1', 'a2'], 'short_answer' => 'x', 'numeric' => 'not a number'] as $type => $value) {
            $component->set("responses.{$this->answer($attempt, $type)->id}", $value);
            $this->assertNoSecrets($this->payload($component));
        }
    }

    public function test_the_page_is_the_same_whichever_option_is_right(): void
    {
        $attempt = $this->start($this->quiz());
        $single = $this->answer($attempt, 'single_choice');
        $html = fn () => preg_replace('/(wire:(id|snapshot|key)|x-data)="[^"]*"/', '', $this->take($attempt)->set("responses.{$single->id}", 'a1')->html());

        $before = $html();
        $single->update(['answer_key' => ['correct' => ['a3']]]);

        $this->assertSame($before, $html());
    }

    public function test_each_answer_is_saved_as_it_changes(): void
    {
        $attempt = $this->start($this->quiz([], [], essay: true));
        [$single, $multiple, $short, $numeric, $essay] = $attempt->answers()->pluck('id')->all();

        $this->take($attempt)
            ->set("responses.{$single}", 'a2')
            ->set("responses.{$multiple}", ['a3', 'a1'])
            ->set("responses.{$short}", '  Paris ')
            ->set("responses.{$numeric}", '3.14')
            ->set("responses.{$essay}", 'Because of the tilt.')
            ->assertHasNoErrors()
            ->assertDontSee('Not yet answered');

        $this->assertSame(
            [['selected' => ['a2']], ['selected' => ['a1', 'a3']], ['text' => 'Paris'], ['text' => '3.14'], ['text' => 'Because of the tilt.']],
            $attempt->answers()->pluck('response')->all(),
        );
    }

    public function test_answers_sent_together_or_one_option_at_a_time_are_saved(): void
    {
        $attempt = $this->start($this->quiz());
        [$single, $multiple, $short, $numeric] = $attempt->answers()->pluck('id')->all();

        $this->take($attempt)
            ->set('responses', [$single => 'a1', $multiple => ['a1'], $short => 'Rome', $numeric => '7'])
            ->set("responses.{$multiple}.1", 'a2');

        $this->assertSame(
            [['selected' => ['a1']], ['selected' => ['a1', 'a2']], ['text' => 'Rome'], ['text' => '7']],
            $attempt->answers()->pluck('response')->all(),
        );
    }

    public function test_clearing_an_answer_makes_it_unanswered(): void
    {
        $attempt = $this->start($this->quiz());
        $this->answerAll($attempt);
        $short = $this->answer($attempt, 'short_answer');
        $multiple = $this->answer($attempt, 'multiple_choice');

        $this->take($attempt)
            ->set("responses.{$short->id}", '   ')
            ->set("responses.{$multiple->id}", [])
            ->assertSee('Not yet answered');

        $this->assertNull($short->fresh()->response);
        $this->assertNull($multiple->fresh()->response);
    }

    /** @return array<string, array{0: string, 1: string, 2: string}> */
    public static function badText(): array
    {
        return [
            'letters in a number' => ['numeric', 'three', 'Enter a number'],
            'long number' => ['numeric', str_repeat('1', 51), '50 characters or fewer'],
            'long short answer' => ['short_answer', str_repeat('x', 256), '255 characters or fewer'],
            'long essay' => ['essay', str_repeat('x', 50001), '50,000 characters or fewer'],
        ];
    }

    #[DataProvider('badText')]
    public function test_a_bad_answer_shows_an_error_and_keeps_the_last_good_one(string $type, string $value, string $message): void
    {
        $attempt = $this->start($this->quiz([], [], essay: true));
        $answer = $this->answer($attempt, $type);
        Attempts::save($answer, ['text' => '5']);

        $component = $this->take($attempt)
            ->set("responses.{$answer->id}", $value)
            ->assertHasErrors("responses.{$answer->id}")
            ->assertSee($message)
            ->call('finish')->assertNoRedirect()->assertDispatched('answer-refused', id: $answer->id); // or the change would be lost
        $this->assertSame(['text' => '5'], $answer->fresh()->response);

        $component->set("responses.{$answer->id}", '6')->assertHasNoErrors();
        $this->assertSame(['text' => '6'], $answer->fresh()->response);
    }

    public function test_made_up_choices_are_dropped(): void
    {
        $attempt = $this->start($this->quiz());
        $single = $this->answer($attempt, 'single_choice');
        $multiple = $this->answer($attempt, 'multiple_choice');

        $this->take($attempt)
            ->set("responses.{$single->id}", 'zz')
            ->set("responses.{$multiple->id}", ['a1', 'zz', 'a1', ['a2']]);

        $this->assertNull($single->fresh()->response);
        $this->assertSame(['selected' => ['a1']], $multiple->fresh()->response);

        $this->take($attempt)->set("responses.{$single->id}", ['a1', 'a2']);
        $this->assertCount(1, $single->fresh()->response['selected']);
    }

    public function test_an_answer_of_another_attempt_cannot_be_saved(): void
    {
        $quiz = $this->quiz();
        $victim = $this->answer($this->start($quiz, $this->member(CourseRole::Student)), 'single_choice');

        $this->take($this->start($quiz))->set("responses.{$victim->id}", 'a1')->assertNotFound();

        $this->assertNull($victim->fresh()->response);
    }

    public function test_the_attempt_cannot_be_swapped_for_another(): void
    {
        $quiz = $this->quiz();
        $other = $this->start($quiz, $this->member(CourseRole::Student));

        $this->expectException(CannotUpdateLockedPropertyException::class);
        $this->take($this->start($quiz))->set('attempt', $other->id);
    }

    public function test_submitting_marks_the_quiz_and_opens_the_review(): void
    {
        $attempt = $this->start($this->quiz());
        $this->answerAll($attempt);

        $this->take($attempt)->call('submit')->assertRedirect(route('quizzes.review', $attempt));

        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->actingAs($this->student)->get(route('quizzes.review', $attempt))->assertSeeInOrder(['Marks', '4.00/4.00', 'Grade', '100.00 out of 100.00']);
    }

    public function test_submitting_leads_to_the_quiz_page_when_answers_are_not_shown(): void
    {
        $quiz = $this->quiz(['review' => $this->grid(['marks'])]);

        $this->take($this->start($quiz))->call('submit')->assertRedirect(route('activities.show', $quiz));
    }

    public function test_after_time_is_up_an_answer_is_refused_and_the_attempt_is_submitted(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10]));
        $answer = $this->answer($attempt, 'single_choice');
        $component = $this->take($attempt)->set("responses.{$answer->id}", 'a2');

        $this->travel(10)->minutes();
        $component->set("responses.{$answer->id}", 'a1')->assertRedirect(route('quizzes.review', $attempt));

        $this->assertSame(['selected' => ['a2']], $answer->fresh()->response);
        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
    }

    public function test_the_timer_can_submit_after_time_is_up(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10]));
        $component = $this->take($attempt);
        $end = now()->addMinutes(10);

        $this->travel(601)->seconds();
        $component->call('submit')->assertRedirect(route('quizzes.review', $attempt));

        $this->assertEquals($end, $attempt->fresh()->submitted_at);
    }

    public function test_the_browser_countdown_ends_just_before_the_server_limit(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10]));
        $this->take($attempt)->assertViewHas('secondsLeft', 598);

        // Closing the quiz sooner shortens the countdown; no limit means no countdown.
        $attempt->activity->update(['closes_at' => now()->addMinute()]);
        $this->take($attempt)->assertViewHas('secondsLeft', 58);
        $this->take($this->start($this->quiz()))->assertViewHas('secondsLeft', null)->assertDontSee('Time left');
    }

    public function test_an_end_more_than_a_day_away_is_shown_as_a_date(): void
    {
        $attempt = $this->start($this->quiz());
        $attempt->activity->update(['closes_at' => now()->addDays(30)]);

        $this->take($attempt)->assertViewHas('secondsLeft', null)->assertDontSee('Time left')->assertSee('Ends');
    }

    public function test_words_sent_with_the_final_submit_are_saved(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10], [], essay: true));
        $essay = $this->answer($attempt, 'essay');
        $component = $this->take($attempt);

        $this->travel(598)->seconds();
        $component->update(calls: [['method' => 'submit', 'params' => [], 'path' => '']], updates: ["responses.{$essay->id}" => 'Last words']);

        $this->assertSame(['text' => 'Last words'], $essay->fresh()->response);
        $this->assertSame(AttemptStatus::Submitted, $attempt->fresh()->status);
    }

    public function test_opening_an_attempt_whose_time_is_up_submits_it(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10]));
        $this->answerAll($attempt);
        $this->travel(1)->days();

        $this->actingAs($this->student)->get(route('quizzes.attempt', $attempt))->assertRedirect(route('quizzes.review', $attempt));

        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->assertEquals(4, $attempt->answers()->sum('points'));
    }

    public function test_a_page_left_open_cannot_change_a_submitted_attempt(): void
    {
        $attempt = $this->start($this->quiz());
        $answer = $this->answer($attempt, 'single_choice');
        $first = $this->take($attempt);
        $second = $this->take($attempt);
        Attempts::submit($attempt->fresh());

        $first->set("responses.{$answer->id}", 'a1')->assertRedirect();
        $second->call('submit')->assertRedirect();

        $this->assertNull($answer->fresh()->response);
        $this->assertEquals(0, $answer->fresh()->points);
    }

    /** @return array<string, array{0: string, 1: int}> */
    public static function otherPeople(): array
    {
        return [
            'teacher' => ['teacher', 403],
            'assistant' => ['assistant', 403],
            'admin' => ['admin', 403],
            'manager' => ['manager', 403],
            'another student' => ['student', 404],
            'outsider' => ['outsider', 404],
        ];
    }

    #[DataProvider('otherPeople')]
    public function test_only_its_owner_can_take_an_attempt(string $who, int $status): void
    {
        $attempt = $this->start($this->quiz());
        $answer = $this->answer($attempt, 'single_choice');
        $saving = $this->take($attempt);
        $submitting = $this->take($attempt);

        $this->actingAs($this->person($who))->get(route('quizzes.attempt', $attempt))->assertStatus($status);

        // The same person sending the owner's page state to the actions directly.
        $saving->set("responses.{$answer->id}", 'a1')->assertStatus($status);
        $submitting->call('submit')->assertStatus($status);

        $this->assertNull($answer->fresh()->response);
        $this->assertSame(AttemptStatus::InProgress, $attempt->fresh()->status);
    }

    public function test_a_guest_is_sent_to_sign_in(): void
    {
        $attempt = $this->start($this->quiz());

        $this->get(route('quizzes.attempt', $attempt))->assertRedirect(route('login'));
        $this->get(route('quizzes.review', $attempt))->assertRedirect(route('login'));
    }

    public function test_a_student_removed_from_the_course_cannot_go_on(): void
    {
        $attempt = $this->start($this->quiz());
        $this->student->enrolments()->update(['ended_at' => now()]);

        $this->actingAs($this->student->fresh())->get(route('quizzes.attempt', $attempt))->assertNotFound();
    }

    public function test_a_quiz_hidden_during_an_attempt_is_not_shown(): void
    {
        $quiz = $this->quiz();
        $attempt = $this->start($quiz);
        $quiz->update(['is_visible' => false]);

        $this->actingAs($this->student)->get(route('quizzes.attempt', $attempt))->assertNotFound();
    }

    public function test_a_script_in_a_question_or_option_does_not_run(): void
    {
        $quiz = $this->quiz();
        $quiz->slots()->first()->question->latestVersion->update([
            'text' => '<script>alert(1)</script>Hello',
            'content' => ['options' => [['id' => 'a1', 'text' => '<img src=x onerror=alert(2)>'], ['id' => 'a2', 'text' => 'No']]],
        ]);

        $this->actingAs($this->student)->get(route('quizzes.attempt', $this->start($quiz)))
            ->assertOk()
            ->assertDontSee('<script>alert(1)', false)
            ->assertDontSee('<img src=x', false);
    }

    private function take(QuizAttempt $attempt): Testable
    {
        return Livewire::actingAs($this->student)->test(TakeQuiz::class, ['attempt' => $attempt->fresh()]);
    }

    public function test_free_navigation_opens_any_page_and_remembers_it(): void
    {
        $attempt = $this->start($this->quiz(pages: true));

        $this->take($attempt)
            ->assertSee('Question 1')->assertDontSee('Previous page')
            ->assertDontSee('What is the capital of France?')
            ->call('goTo', 3)
            ->assertSee('What is the capital of France?')->assertSee('Previous page')->assertSee('Next page')
            ->assertDispatched('page-shown')
            ->call('goTo', 99) // past the end means the last page
            ->assertSee('What is pi')->assertDontSee('Next page');

        $this->assertSame(4, $attempt->fresh()->current_page);
        $this->take($attempt)->assertSet('page', 4);
        $this->actingAs($this->student)->get(route('quizzes.attempt', ['attempt' => $attempt, 'page' => 2]))->assertSee('Which of these are planets?');
    }

    public function test_sequential_navigation_only_goes_forward(): void
    {
        $attempt = $this->start($this->quiz(['navigation' => 'sequential'], pages: true));

        $this->take($attempt)->call('goTo', 3)->assertForbidden();
        $this->take($attempt)->call('goTo', 2)->assertOk()->assertSee('Which of these are planets?')->assertDontSee('Previous page')
            ->assertDontSee(route('quizzes.attempt', ['attempt' => $attempt, 'page' => 1]), false);
        $this->take($attempt)->call('goTo', 1)->assertForbidden();

        // The address does not get around it.
        $this->actingAs($this->student)->get(route('quizzes.attempt', ['attempt' => $attempt, 'page' => 1]))->assertSee('Which of these are planets?');
        $this->assertSame(2, $attempt->fresh()->current_page);
    }

    public function test_an_answer_on_another_page_cannot_be_changed_from_this_one(): void
    {
        $attempt = $this->start($this->quiz(['navigation' => 'sequential'], pages: true));
        $later = $this->answer($attempt, 'numeric');

        $this->take($attempt)->set("responses.{$later->id}", '1')->assertNotFound();
        $this->assertNull($later->fresh()->response);
    }

    public function test_a_question_can_be_flagged_and_the_flag_removed(): void
    {
        $attempt = $this->start($this->quiz());
        $answer = $this->answer($attempt, 'numeric');

        $component = $this->take($attempt)->call('flagQuestion', $answer->id)->assertSee('Remove flag')->assertSee('Flagged');
        $this->assertTrue($answer->fresh()->flagged);

        $component->call('flagQuestion', $answer->id)->assertDontSee('Remove flag');
        $this->assertFalse($answer->fresh()->flagged);

        $victim = $this->answer($this->start($this->quiz(), $this->member(CourseRole::Student)), 'numeric');
        $component->call('flagQuestion', $victim->id)->assertNotFound();
        $this->assertFalse($victim->fresh()->flagged);
    }

    public function test_text_between_questions_has_no_number_and_no_mark(): void
    {
        $quiz = $this->quiz();
        Question::factory()->description()->inQuiz($quiz)->create();
        Question::factory()->trueFalse()->inQuiz($quiz)->create();

        $this->actingAs($this->student)->get(route('quizzes.attempt', $this->start($quiz->fresh())))
            ->assertSeeInOrder(['Question 4', 'Information', 'Read the text before you go on.', 'Question 5'])
            ->assertDontSee('Question 6');
    }

    public function test_the_teachers_picture_setting_shows_who_takes_the_attempt(): void
    {
        $this->take($this->start($this->quiz()))->assertDontSee($this->student->name);
        $this->take($this->start($this->quiz(['show_user_picture' => 'large'])))->assertSee($this->student->name);
    }
}
