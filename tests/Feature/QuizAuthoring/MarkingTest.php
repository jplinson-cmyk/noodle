<?php

namespace Tests\Feature\QuizAuthoring;

use App\Enums\AttemptStatus;
use App\Livewire\Quizzes\Authoring\AttemptList;
use App\Livewire\Quizzes\Authoring\MarkAttempt;
use App\Models\Activity;
use App\Models\Enrolment;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Quizzes\AttemptGrader;
use App\Quizzes\Authoring\RemarkQuestion;
use Illuminate\Support\Facades\DB;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class MarkingTest extends QuizAuthoringTestCase
{
    #[DataProvider('access')]
    public function test_who_can_see_and_mark_attempts(string $role, int $status): void
    {
        $attempt = $this->essay();
        $this->actingAs($this->person($role));

        $this->get(route('quizzes.attempts', $this->quiz))->assertStatus($status);
        $this->get(route('quizzes.mark', $attempt))->assertStatus($status);
    }

    public static function access(): array
    {
        return [['admin', 200], ['manager', 200], ['teacher', 200], ['assistant', 200], ['student', 403], ['other', 404]];
    }

    public function test_signed_out_visitors_are_sent_to_sign_in(): void
    {
        $attempt = $this->essay();

        $this->get(route('quizzes.attempts', $this->quiz))->assertRedirect(route('login'));
        $this->get(route('quizzes.mark', $attempt))->assertRedirect(route('login'));
    }

    public function test_a_student_cannot_open_the_marking_page_of_their_own_attempt(): void
    {
        $attempt = $this->attempt([$this->question()->id => ['selected' => ['a1']]]);

        $this->actingAs($this->student)->get(route('quizzes.mark', $attempt))->assertForbidden()->assertDontSee('Mercury');
    }

    public function test_a_teacher_of_another_course_finds_nothing(): void
    {
        $attempt = $this->essay();
        $this->actingAs(Enrolment::factory()->teacher()->create()->user);

        $this->get(route('quizzes.attempts', $this->quiz))->assertNotFound();
        $this->get(route('quizzes.mark', $attempt))->assertNotFound();
    }

    public function test_a_hidden_quiz_is_not_found_for_a_student(): void
    {
        $this->quiz->forceFill(['is_visible' => false])->save();

        $this->actingAs($this->student)->get(route('quizzes.attempts', $this->quiz))->assertNotFound();
    }

    public function test_an_activity_of_another_type_is_not_found(): void
    {
        $page = Activity::factory()->for($this->course)->page()->create();

        $this->actingAs($this->teacher)->get(route('quizzes.attempts', $page))->assertNotFound();
    }

    public function test_the_list_shows_this_quiz_only_and_can_be_filtered(): void
    {
        $question = $this->question('essay');
        $this->attempt([$question->id => ['text' => 'x']]);
        $done = $this->person('student');
        $this->attempt([$question->id => null], 'graded', $done);
        $elsewhere = QuizAttempt::factory()->submitted()->create();

        Livewire::actingAs($this->teacher)->test(AttemptList::class, ['activity' => $this->quiz])
            ->assertSee($this->student->name)->assertSee($done->name)->assertDontSee($elsewhere->user->name)
            ->set('status', 'submitted')
            ->assertSee($this->student->name)->assertDontSee($done->name)
            ->set('status', 'nonsense')
            ->assertSee($done->name);
    }

    public function test_the_attempt_list_opens_with_an_attempt_in_every_state(): void
    {
        $question = $this->question();

        foreach (AttemptStatus::cases() as $status) {
            $this->attempt([$question->id => null], $status->value, $this->person('student'));
        }

        Livewire::actingAs($this->teacher)->test(AttemptList::class, ['activity' => $this->quiz])->assertOk()->assertSee('Never submitted');
    }

    public function test_the_number_of_queries_does_not_grow_with_the_list(): void
    {
        $question = $this->question();
        $count = function () {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::actingAs($this->teacher->fresh())->test(AttemptList::class, ['activity' => $this->quiz->fresh()])->assertOk();

            return count(DB::getQueryLog());
        };

        $this->attempt([$question->id => null], 'graded');
        $count(); // the first page view also fills caches
        $one = $count();

        for ($i = 0; $i < 5; $i++) {
            $this->attempt([$question->id => null], 'graded', $this->person('student'));
        }

        $this->assertSame($one, $count());
    }

    public function test_an_assistant_marks_an_essay_and_the_score_is_recorded(): void
    {
        $assistant = $this->person('assistant');
        $choice = $this->question();
        $essay = $this->question('essay', mark: 4);
        $attempt = $this->attempt([$choice->id => ['selected' => ['a1']], $essay->id => ['text' => 'Because of the tilt.']]);
        AttemptGrader::grade($attempt);
        [$auto, $answer] = $attempt->answers()->get()->all();

        $this->marking($attempt, $assistant)
            ->assertSee('Because of the tilt.')
            ->assertSee('Needs a mark')
            ->set("marks.{$answer->id}.points", '2.5')
            ->set("marks.{$answer->id}.feedback", 'Good start.')
            ->call('save')
            ->assertHasNoErrors()
            ->assertSee('This attempt is fully marked.');

        $answer->refresh();
        $this->assertSame('2.50000', $answer->points);
        $this->assertSame('Good start.', $answer->feedback);
        $this->assertSame($assistant->id, $answer->marked_by);
        $this->assertSame(['text' => 'Because of the tilt.'], $answer->response);
        $this->assertNull($auto->fresh()->marked_by);
        $this->assertSame('graded', $attempt->fresh()->status->value);
        $this->assertSame('70.00', $this->gradeOf($this->student)->points);
        $this->assertNull($this->gradeOf($this->student)->graded_by);
    }

    public function test_an_unmarked_essay_can_be_left_for_later(): void
    {
        $attempt = $this->essay();

        $this->marking($attempt)->call('save')->assertHasNoErrors()->assertSee('Some answers still need a mark.');

        $this->assertSame('submitted', $attempt->fresh()->status->value);
    }

    public function test_an_essay_mark_can_be_changed_but_not_taken_back(): void
    {
        $attempt = $this->essay();
        $field = 'marks.'.$attempt->answers()->value('id').'.points';

        $this->marking($attempt)
            ->set($field, '1')->call('save')->assertHasNoErrors()
            ->set($field, '')->call('save')->assertHasErrors($field)
            ->set($field, '0')->call('save')->assertHasNoErrors();

        $this->assertSame('0.00', $this->gradeOf($this->student)->points);
    }

    #[DataProvider('badMarks')]
    public function test_a_mark_outside_the_range_is_refused(string $points): void
    {
        $attempt = $this->essay();
        $field = 'marks.'.$attempt->answers()->value('id').'.points';

        $this->marking($attempt)->set($field, $points)->call('save')->assertHasErrors($field);

        $this->assertNull($attempt->answers()->first()->points);
    }

    public static function badMarks(): array
    {
        return [['1.01'], ['-0.5'], ['lots'], ['0.123']];
    }

    public function test_an_automatic_mark_can_be_corrected_and_given_back(): void
    {
        $attempt = $this->attempt([$this->question()->id => ['selected' => ['a2']]]);
        AttemptGrader::grade($attempt);
        $answer = $attempt->answers()->first();

        $marking = $this->marking($attempt)->set("marks.{$answer->id}.points", '0.5')->call('save');
        $this->assertSame([$this->teacher->id, '0.50000'], [$answer->refresh()->marked_by, $answer->points]);

        $marking->set("marks.{$answer->id}.points", '')->call('save')->assertHasNoErrors();
        $this->assertSame([null, '0.00000'], [$answer->refresh()->marked_by, $answer->points]);
    }

    public function test_a_mark_that_changed_while_the_page_was_open_is_left_alone(): void
    {
        $choice = $this->question();
        $essay = $this->question('essay');
        $attempt = $this->attempt([$choice->id => ['selected' => ['a2']], $essay->id => ['text' => 'My essay']]);
        AttemptGrader::grade($attempt);
        [$auto, $written] = $attempt->answers()->get()->all();
        $marking = $this->marking($attempt)->assertSet("marks.{$auto->id}.points", '0');

        $choice->latestVersion->update(['answer_key' => ['correct' => ['a2']]]);
        app(RemarkQuestion::class)($choice, $this->quiz);

        $marking->set("marks.{$written->id}.points", '1')->call('save')
            ->assertHasNoErrors()
            ->assertSet("marks.{$auto->id}.points", '1');

        $this->assertSame([null, '1.00000'], [$auto->refresh()->marked_by, $auto->points]);
        $this->assertSame('100.00', $this->gradeOf($this->student)->points);
    }

    public function test_two_markers_do_not_undo_each_other(): void
    {
        $attempt = $this->attempt([$this->question()->id => ['selected' => ['a2']], $this->question('essay')->id => ['text' => 'My essay']]);
        AttemptGrader::grade($attempt);
        [$auto, $written] = $attempt->answers()->get()->all();
        $assistant = $this->person('assistant');
        $second = $this->marking($attempt, $assistant);

        $this->marking($attempt)
            ->set("marks.{$auto->id}.points", '0.5')
            ->set("marks.{$written->id}", ['points' => '0.75', 'feedback' => 'Clear.'])
            ->call('save')->assertHasNoErrors();

        // The second marker has not touched the first marker's essay mark, so its empty field is no error.
        Livewire::actingAs($assistant);
        $second->set("marks.{$auto->id}.feedback", 'See page 3.')->call('save')->assertHasNoErrors();

        $this->assertSame([$this->teacher->id, '0.50000', 'See page 3.'], [$auto->refresh()->marked_by, $auto->points, $auto->feedback]);
        $this->assertSame([$this->teacher->id, '0.75000', 'Clear.'], [$written->refresh()->marked_by, $written->points, $written->feedback]);
    }

    public function test_replacing_a_newer_mark_takes_a_second_save(): void
    {
        $attempt = $this->essay();
        $answer = $attempt->answers()->first();
        $assistant = $this->person('assistant');
        $second = $this->marking($attempt, $assistant);

        $this->marking($attempt)->set("marks.{$answer->id}", ['points' => '0.75', 'feedback' => 'Clear.'])->call('save');

        Livewire::actingAs($assistant);
        $second->set("marks.{$answer->id}", ['points' => '0.25', 'feedback' => 'Too short.'])->call('saveAndNext')
            ->assertNoRedirect()
            ->assertHasErrors(["marks.{$answer->id}.points", "marks.{$answer->id}.feedback"])
            ->assertSee('This mark is now 0.75.');
        $this->assertSame([$this->teacher->id, '0.75000', 'Clear.'], [$answer->refresh()->marked_by, $answer->points, $answer->feedback]);

        $second->call('save')->assertHasNoErrors();
        $this->assertSame([$assistant->id, '0.25000', 'Too short.'], [$answer->refresh()->marked_by, $answer->points, $answer->feedback]);
    }

    public function test_answers_of_another_attempt_are_ignored(): void
    {
        $attempt = $this->essay();
        $other = $this->essay($this->person('student'))->answers()->first();

        $this->marking($attempt)->set("marks.{$other->id}", ['points' => '1', 'feedback' => 'x'])->call('save');

        $this->assertNull($other->fresh()->points);
        $this->assertNull($other->fresh()->feedback);
    }

    public function test_nobody_marks_their_own_attempt(): void
    {
        $attempt = $this->essay();
        Enrolment::where('user_id', $this->student->id)->update(['role' => 'assistant']);

        $this->actingAs($this->student->fresh())->get(route('quizzes.mark', $attempt))->assertForbidden();
        $this->get(route('quizzes.attempts', $this->quiz))->assertOk()->assertDontSee(route('quizzes.mark', $attempt));
    }

    public function test_saving_checks_permission_again(): void
    {
        $attempt = $this->essay();

        foreach (['save', 'saveAndNext'] as $action) {
            $marking = $this->marking($attempt);

            $this->setRole('student');
            $marking->call($action)->assertForbidden();
            $this->setRole('teacher');
        }
    }

    public function test_an_open_attempt_can_be_read_but_not_marked(): void
    {
        $attempt = $this->attempt([$this->question('essay')->id => ['text' => 'Draft words']], 'in_progress');

        $this->marking($attempt)->assertSee('Draft words')->assertDontSee('Save marks')->call('save')->assertNotFound();

        $this->assertSame('in_progress', $attempt->fresh()->status->value);
    }

    public function test_the_attempt_is_locked(): void
    {
        $this->expectException(CannotUpdateLockedPropertyException::class);

        $this->marking($this->essay())->set('attempt', 1);
    }

    public function test_save_and_next_opens_the_next_one_that_needs_marking(): void
    {
        $first = $this->essay();
        $second = $this->essay($this->person('student'));
        $mark = fn (QuizAttempt $attempt) => $this->marking($attempt)
            ->set('marks.'.$attempt->answers()->value('id').'.points', '1')
            ->call('saveAndNext');

        $mark($first)->assertRedirect(route('quizzes.mark', $second));
        $mark($second)->assertRedirect(route('quizzes.attempts', $this->quiz));
    }

    public function test_student_answers_cannot_run_scripts(): void
    {
        $attempt = $this->attempt([
            $this->question('essay', ['content' => ['format' => 'plain']])->id => ['text' => '<script>alert(1)</script>'],
            $this->question('essay')->id => ['text' => 'Hi <script>alert(1)</script>'],
        ]);

        $this->marking($attempt)->assertDontSeeHtml('<script>alert(1)')->assertSee('<script>alert(1)</script>');
    }

    private function essay(?User $student = null): QuizAttempt
    {
        $question = $this->quiz->slots()->first()?->question ?? $this->question('essay');

        return $this->attempt([$question->id => ['text' => 'My essay']], student: $student);
    }

    private function setRole(string $role): void
    {
        Enrolment::where('user_id', $this->teacher->id)->update(['role' => $role]);
        $this->teacher->unsetRelation('enrolments');
    }

    private function marking(QuizAttempt $attempt, ?User $marker = null): Testable
    {
        return Livewire::actingAs($marker ?? $this->teacher)->test(MarkAttempt::class, ['attempt' => $attempt]);
    }
}
