<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\AttemptStatus;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Livewire\Quizzes\Taking\ReviewAttempt;
use App\Models\Grade;
use App\Models\Group;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Quizzes\Attempts;
use App\Quizzes\ReviewOptions;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class ReviewAttemptTest extends QuizTakingTestCase
{
    public function test_a_student_reviews_answers_after_submitting(): void
    {
        $attempt = $this->finished($this->quiz([], [], essay: true));
        $attempt->answers()->get()->last()->update(['feedback' => 'Good start.']);

        $this->actingAs($this->student)->get(route('quizzes.review', $attempt))
            ->assertOk()
            ->assertSee('EXPLANATION-SECRET')
            ->assertSee('ACCEPTED-SECRET')
            ->assertSee('98765.4321')
            ->assertSeeInOrder(['Started on', 'State', 'Finished', 'Completed on', 'Time taken', 'Not yet graded'])
            ->assertSee('Good start.')
            ->assertSee('Requires grading')
            ->assertSee('Finish review')
            ->assertDontSee('Make comment or override mark');
    }

    /** @return array<string, array{0: list<string>, 1: list<string>}> */
    public static function reviewIsOff(): array
    {
        return ['marks only' => [['marks'], ['immediately', 'open', 'closed']], 'after close, still open' => [ReviewOptions::WHAT, ['closed']]];
    }

    /**
     * @param  list<string>  $what
     * @param  list<string>  $when
     */
    #[DataProvider('reviewIsOff')]
    public function test_review_follows_the_review_grid(array $what, array $when): void
    {
        $attempt = $this->finished($this->quiz(['review' => $this->grid($what, $when)], ['closes_at' => now()->addDay()]));

        $response = $this->actingAs($this->student)->get(route('quizzes.review', $attempt))->assertForbidden();
        $this->assertNoSecrets($response->getContent());
        Livewire::actingAs($this->student)->test(ReviewAttempt::class, ['attempt' => $attempt])->assertForbidden();
    }

    public function test_after_close_opens_the_review_once_the_quiz_has_closed(): void
    {
        $attempt = $this->finished($this->quiz(['review' => $this->grid(ReviewOptions::WHAT, ['closed'])], ['closes_at' => now()->addDay()]));

        $this->travel(25)->hours();
        $this->actingAs($this->student)->get(route('quizzes.review', $attempt))->assertOk()->assertSee('ACCEPTED-SECRET');
    }

    public function test_an_attempt_in_progress_cannot_be_reviewed_by_its_student(): void
    {
        $attempt = $this->start($this->quiz());

        $this->actingAs($this->student)->get(route('quizzes.review', $attempt))->assertForbidden();
    }

    public function test_marks_that_are_not_released_hide_the_review(): void
    {
        $quiz = $this->quiz();
        $attempt = $this->finished($quiz);
        $component = Livewire::actingAs($this->student)->test(ReviewAttempt::class, ['attempt' => $attempt])->assertOk();

        $quiz->gradeItem->update(['is_visible' => false]);

        $this->actingAs($this->student)->get(route('quizzes.review', $attempt))->assertForbidden();
        $component->call('$refresh')->assertForbidden(); // a page left open
    }

    public function test_a_grade_hidden_for_one_student_hides_the_review_for_them_only(): void
    {
        $quiz = $this->quiz();
        [$attempt, $other] = [$this->finished($quiz), $this->finished($quiz, $classmate = $this->member(CourseRole::Student))];
        GradeBook::hide($quiz->gradeItem->grades()->where('user_id', $this->student->id)->sole());

        $this->actingAs($this->student)->get(route('quizzes.review', $attempt))->assertForbidden();
        $this->actingAs($this->student)->get(route('activities.show', $quiz))->assertOk()
            ->assertSee('Not available')->assertDontSee('4.00 / 4.00')->assertDontSee('Highest grade: 100')->assertDontSee(route('quizzes.review', $attempt));
        $this->actingAs($classmate)->get(route('quizzes.review', $other))->assertOk()->assertSee('4.00/4.00');
        $this->actingAs($this->member(CourseRole::Teacher))->get(route('quizzes.review', $attempt))->assertOk();
    }

    public function test_opening_the_review_of_an_attempt_whose_time_is_up_submits_it(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10]));
        $this->travel(11)->minutes();

        $this->actingAs($this->student)->get(route('quizzes.review', $attempt))->assertOk()->assertSee('0.00/4.00');
        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
    }

    /** @return array<string, array{0: string, 1: int}> */
    public static function people(): array
    {
        return [
            'teacher' => ['teacher', 200],
            'assistant' => ['assistant', 200],
            'admin' => ['admin', 200],
            'manager' => ['manager', 200],
            'another student' => ['student', 404],
            'outsider' => ['outsider', 404],
        ];
    }

    #[DataProvider('people')]
    public function test_staff_see_any_attempt_and_other_students_see_none(string $who, int $status): void
    {
        $attempt = $this->finished($this->quiz(['review' => $this->grid(['marks'])]));

        $response = $this->actingAs($this->person($who))->get(route('quizzes.review', $attempt))->assertStatus($status);

        if ($status === 200) {
            $response->assertSee('Attempt by '.$this->student->name)->assertSee('ACCEPTED-SECRET')->assertSee('Make comment or override mark');
        }
    }

    public function test_a_script_in_an_answer_does_not_run(): void
    {
        $attempt = $this->start($this->quiz([], [], essay: true));
        Attempts::save($attempt->answers()->get()->last(), ['text' => 'My words <script>alert(1)</script> <img src=x onerror=alert(2)>']);
        Attempts::submit($attempt);

        $this->actingAs($this->member(CourseRole::Teacher))->get(route('quizzes.review', $attempt))
            ->assertOk()->assertSee('My words')->assertDontSee('<script>alert(1)', false)->assertDontSee('<img src=x', false);
    }

    /** @return array<string, array{0: list<string>, 1: list<string>, 2: list<string>}> */
    public static function parts(): array
    {
        return [
            'the attempt only' => [['attempt'], ['Which planet'], ['EXPLANATION-SECRET', 'ACCEPTED-SECRET', '4.00/4.00', 'Correct', 'WELL-DONE']],
            'marks' => [['attempt', 'marks'], ['4.00/4.00'], ['EXPLANATION-SECRET', 'ACCEPTED-SECRET', 'WELL-DONE']],
            'general feedback' => [['attempt', 'general'], ['EXPLANATION-SECRET'], ['ACCEPTED-SECRET', '4.00/4.00', 'WELL-DONE']],
            'right answer' => [['attempt', 'answer'], ['ACCEPTED-SECRET'], ['EXPLANATION-SECRET', '4.00/4.00', 'WELL-DONE']],
            'overall feedback' => [['attempt', 'overall'], ['WELL-DONE'], ['EXPLANATION-SECRET', 'ACCEPTED-SECRET', '4.00/4.00']],
        ];
    }

    /**
     * @param  list<string>  $on
     * @param  list<string>  $seen
     * @param  list<string>  $unseen
     */
    #[DataProvider('parts')]
    public function test_each_part_of_the_grid_shows_only_its_own_part(array $on, array $seen, array $unseen): void
    {
        $quiz = $this->quiz(['review' => $this->grid($on)]);
        $quiz->quiz->feedbackBands()->createMany([['min_percent' => 50, 'text' => 'WELL-DONE'], ['min_percent' => 0, 'text' => 'TRY-HARDER']]);
        $attempt = $this->finished($quiz);

        $page = $this->actingAs($this->student)->get(route('quizzes.review', $attempt))->assertOk()->assertDontSee('TRY-HARDER');
        array_map(fn (string $text) => $page->assertSee($text), $seen);
        array_map(fn (string $text) => $page->assertDontSee($text), $unseen);
    }

    public function test_the_page_can_show_one_page_at_a_time(): void
    {
        $this->review($this->finished($this->quiz(pages: true)), $this->student)
            ->assertSee('Which planet')->assertSee('What is pi')
            ->call('switchPaging')->assertSee('Which planet')->assertDontSee('What is pi')
            ->call('goTo', 4)->assertDontSee('Which planet')->assertSee('What is pi')->assertDontSee('Next page');
    }

    public function test_staff_comment_and_override_a_mark(): void
    {
        $teacher = $this->member(CourseRole::Teacher);
        $attempt = $this->finished($this->quiz([], [], essay: true));
        $essay = $this->answer($attempt, 'essay');
        $single = $this->answer($attempt, 'single_choice');

        $component = $this->review($attempt, $teacher)
            ->call('openMark', $essay->id)
            ->set('points', '2')->call('saveMark')->assertHasErrors('points')
            ->set('points', '0.5')->set('comment', 'Half of it is right.')->call('saveMark')->assertHasNoErrors();

        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->assertSame([0.5, 'Half of it is right.', $teacher->id], [(float) $essay->fresh()->points, $essay->fresh()->feedback, $essay->fresh()->marked_by]);
        $this->assertEquals(90, Grade::sole()->points);

        // Clearing a person's mark brings the automatic one back; an essay has none.
        $component->call('openMark', $single->id)->set('points', '0')->call('saveMark');
        $this->assertEquals(70, Grade::sole()->points);
        $component->call('openMark', $single->id)->assertSet('points', '0')->set('points', '')->call('saveMark');
        $this->assertEquals(90, Grade::sole()->points);
        $component->call('openMark', $essay->id)->set('points', '')->call('saveMark')->assertHasErrors('points');
    }

    public function test_a_student_cannot_mark_and_a_marker_stays_inside_the_attempt(): void
    {
        $quiz = $this->quiz([], [], essay: true);
        $attempt = $this->finished($quiz);
        $elsewhere = $this->answer($this->finished($quiz, $this->member(CourseRole::Student)), 'essay');

        $this->review($attempt, $this->student)->call('openMark', $this->answer($attempt, 'essay')->id)->assertForbidden();
        $this->review($attempt, $this->member(CourseRole::Teacher))->call('openMark', $elsewhere->id)->assertNotFound();
        $this->assertNull($elsewhere->fresh()->points);
    }

    public function test_an_assistant_only_reaches_their_own_groups(): void
    {
        $quiz = $this->quiz([], ['group_mode' => 'separate']);
        $attempt = $this->finished($quiz);
        $assistant = $this->member(CourseRole::Assistant);

        $this->actingAs($assistant)->get(route('quizzes.review', $attempt))->assertNotFound();

        $group = Group::factory()->for($this->course)->create();
        Groups::add($group, [$this->student->id, $assistant->id]);
        $this->actingAs($assistant->fresh())->get(route('quizzes.review', $attempt))->assertOk();
    }

    public function test_an_abandoned_attempt_shows_no_grade(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10, 'time_expiry_action' => 'abandon']));
        $this->answerAll($attempt);
        $this->travel(11)->minutes();

        $this->actingAs($this->member(CourseRole::Teacher))->get(route('quizzes.review', $attempt))
            ->assertSee('Never submitted')->assertDontSee('100.00 out of 100.00')->assertDontSee('Make comment or override mark');
    }

    private function review(QuizAttempt $attempt, User $person): Testable
    {
        return Livewire::actingAs($person)->test(ReviewAttempt::class, ['attempt' => $attempt->fresh()]);
    }
}
