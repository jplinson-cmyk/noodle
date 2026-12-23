<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\AttemptStatus;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\Grade;
use App\Models\Group;
use App\Models\QuestionVersion;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\QuizOverride;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Attempts;
use App\Quizzes\Taking\Limits;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Database\Events\TransactionRolledBack;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;

class AttemptsTest extends QuizTakingTestCase
{
    public function test_starting_copies_the_questions_and_their_keys(): void
    {
        $attempt = $this->start($this->quiz());
        $answers = $attempt->answers()->get();

        $this->assertSame(AttemptStatus::InProgress, $attempt->status);
        $this->assertSame(1, $attempt->number);
        $this->assertNull($attempt->expires_at);
        $this->assertSame([1, 2, 3, 4], $answers->pluck('position')->all());
        $this->assertSame(['type', 'prompt', 'options', 'numbering'], array_keys($answers[0]->question));
        $this->assertSame('single_choice', $answers[0]->question['type']);
        $this->assertSame(['a1', 'a2', 'a3'], array_column($answers[0]->question['options'], 'id'));
        $this->assertSame(['correct' => ['a1'], 'explanation' => 'EXPLANATION-SECRET'], $answers[0]->answer_key);
        $this->assertSame(1, AuditEvent::where('name', 'attempt.started')->where('course_id', $this->course->id)->count());
    }

    public function test_starting_twice_returns_the_same_attempt(): void
    {
        $quiz = $this->quiz(['max_attempts' => null]);

        $this->assertTrue($this->start($quiz)->is($this->start($quiz)));
        $this->assertSame(1, QuizAttempt::count());
        $this->assertSame(4, QuizAnswer::count());
    }

    public function test_a_second_click_that_loses_the_race_gets_the_first_attempt(): void
    {
        $quiz = $this->quiz();

        $other = fn () => DB::table('quiz_attempts')->insert([
            'activity_id' => $quiz->id, 'user_id' => $this->student->id, 'number' => 1,
            'status' => 'in_progress', 'started_at' => now(),
        ]);

        // The other request's row appears between our check and our insert. There is one connection here,
        // so our rollback removes it too: put it back, as if it had been committed elsewhere.
        QuizAttempt::creating(function () use ($other) {
            $other();
        });
        Event::listen(TransactionRolledBack::class, fn () => QuizAttempt::exists() || $other());

        $this->assertSame(1, $this->start($quiz)->number);
        $this->assertSame(1, QuizAttempt::count());
    }

    public function test_the_attempt_ends_at_the_earliest_of_limit_quiz_close_and_course_end(): void
    {
        $limit = $this->start($this->quiz(['time_limit_minutes' => 30], ['closes_at' => now()->addHour()]));
        $close = $this->start($this->quiz(['time_limit_minutes' => 90], ['closes_at' => now()->addHour()]));
        $this->course->update(['ends_at' => now()->addMinutes(10)]);
        $end = $this->start($this->quiz(['time_limit_minutes' => 90], ['closes_at' => now()->addHour()]));

        $this->assertEquals(now()->addMinutes(30), $limit->fresh()->expires_at);
        $this->assertEquals(now()->addHour(), $close->fresh()->expires_at);
        $this->assertEquals(now()->addMinutes(10), $end->fresh()->expires_at);
    }

    public function test_attempts_are_limited(): void
    {
        $quiz = $this->quiz(['max_attempts' => 2]);

        Attempts::submit($this->start($quiz));
        $second = $this->start($quiz);
        $this->assertSame(2, $second->number);
        Attempts::submit($second);

        $this->expectException(AuthorizationException::class);
        $this->start($quiz);
    }

    public function test_an_attempt_that_ran_out_counts_against_the_limit(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10]);
        $attempt = $this->start($quiz);
        $this->travel(11)->minutes();

        try {
            $this->start($quiz);
            $this->fail('A second attempt was started.');
        } catch (AuthorizationException) {
            $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
            $this->assertSame(1, QuizAttempt::count());
        }
    }

    public function test_unlimited_attempts(): void
    {
        $quiz = $this->quiz(['max_attempts' => null]);

        foreach (range(1, 4) as $number) {
            $attempt = $this->start($quiz);
            $this->assertSame($number, $attempt->number);
            Attempts::submit($attempt);
        }
    }

    public function test_a_quiz_without_questions_cannot_be_started(): void
    {
        $quiz = Activity::factory()->for($this->course)->quiz()->create();

        $this->expectException(AuthorizationException::class);
        $this->start($quiz->fresh());
    }

    /** @return array<string, array{0: string}> */
    public static function peopleWhoCannotStart(): array
    {
        return array_combine($who = ['teacher', 'assistant', 'admin', 'manager', 'outsider', 'former student'], array_map(fn ($w) => [$w], $who));
    }

    #[DataProvider('peopleWhoCannotStart')]
    public function test_only_students_of_the_course_can_start(string $who): void
    {
        $quiz = $this->quiz();

        try {
            $this->start($quiz, $this->person($who));
            $this->fail("A {$who} started an attempt.");
        } catch (AuthorizationException) {
            $this->assertSame(0, QuizAttempt::count());
        }
    }

    /** @return array<string, array{0: array<string, mixed>, 1?: array<string, mixed>}> */
    public static function quizzesThatAreNotOpen(): array
    {
        return [
            'hidden' => [['is_visible' => false]],
            'not open yet' => [['opens_at' => '2999-01-01']],
            'closed' => [['closes_at' => '2001-01-01']],
            'course unpublished' => [[], ['is_published' => false]],
            'course ended' => [[], ['ends_at' => '2001-01-01']],
        ];
    }

    /**
     * @param  array<string, mixed>  $activity
     * @param  array<string, mixed>  $course
     */
    #[DataProvider('quizzesThatAreNotOpen')]
    public function test_a_quiz_that_is_not_open_cannot_be_started(array $activity, array $course = []): void
    {
        $this->course->update($course);

        $this->expectException(AuthorizationException::class);
        $this->start($this->quiz([], $activity));
    }

    public function test_the_snapshot_survives_editing_and_deleting_questions(): void
    {
        $quiz = $this->quiz();
        $attempt = $this->start($quiz);

        foreach ($quiz->slots()->with('question')->get() as $slot) {
            $slot->question->latestVersion->update(['text' => 'Changed', 'answer_key' => ['correct' => ['a3']]]);
            $slot->update(['mark' => 50]);
            $slot->question->delete();
        }

        $this->answerAll($attempt);
        Attempts::submit($attempt);

        $this->assertStringNotContainsString('Changed', $attempt->answers()->first()->question['prompt']);
        $this->assertEquals(4, $attempt->answers()->sum('points'));
        $this->assertEquals(100, Grade::sole()->points);
    }

    public function test_shuffled_order_is_fixed_when_the_attempt_starts(): void
    {
        $attempt = $this->start(tap($this->quiz(['shuffle_within' => true]), fn (Activity $quiz) => $quiz->quiz->sections()->update(['shuffle' => true])));
        $order = fn () => $attempt->answers()->get()->map(fn ($a) => [$a->question_id, $a->question['options'] ?? null])->all();

        $this->assertSame([1, 2, 3, 4], $attempt->answers()->pluck('position')->all());
        $this->assertEqualsCanonicalizing(['a1', 'a2', 'a3'], array_column($attempt->answers()->get()->firstWhere('question.type', 'single_choice')->question['options'], 'id'));
        $this->assertSame($order(), $order());
    }

    public function test_submitting_marks_the_attempt_and_records_completion_once(): void
    {
        $quiz = $this->quiz([], ['completion_rule' => 'submitted']);
        $attempt = $this->start($quiz);
        $this->answerAll($attempt);

        Attempts::submit($attempt);
        $submittedAt = $attempt->fresh()->submitted_at;
        $this->travel(5)->minutes();
        Attempts::submit($attempt->fresh());
        Attempts::submit(QuizAttempt::find($attempt->id));

        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->assertEquals($submittedAt, $attempt->fresh()->submitted_at);
        $this->assertSame(1, AuditEvent::where('name', 'attempt.submitted')->count());
        $this->assertSame(1, $quiz->completions()->where('user_id', $this->student->id)->count());
        $this->assertEquals(100, Grade::sole()->points);
    }

    public function test_unanswered_questions_score_zero_and_an_essay_waits_for_a_person(): void
    {
        $blank = $this->start($this->quiz([], [], essay: true));
        Attempts::submit($blank);

        $this->assertSame(AttemptStatus::Graded, $blank->fresh()->status);
        $this->assertEquals(0, $blank->answers()->sum('points'));

        $written = $this->start($this->quiz([], [], essay: true));
        $this->answerAll($written);
        Attempts::submit($written);

        $this->assertSame(AttemptStatus::Submitted, $written->fresh()->status);
        $this->assertNull($written->answers()->get()->last()->points);
    }

    public function test_nothing_is_saved_at_or_after_the_end(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10]));
        $answer = $attempt->answers()->first();

        $this->travel(599)->seconds();
        Attempts::save($answer, ['selected' => ['a2']]);
        $this->assertSame(['selected' => ['a2']], $answer->fresh()->response);

        $this->travel(1)->seconds();

        try {
            Attempts::save($answer, ['selected' => ['a1']]);
            $this->fail('An answer was saved after time was up.');
        } catch (AuthorizationException) {
            $this->assertSame(['selected' => ['a2']], $answer->fresh()->response);
        }
    }

    public function test_nothing_is_saved_after_submitting(): void
    {
        $attempt = $this->start($this->quiz());
        Attempts::submit($attempt);
        $answer = $attempt->answers()->first();

        try {
            Attempts::save($answer, ['selected' => ['a1']]);
            $this->fail('An answer was saved after submitting.');
        } catch (AuthorizationException) {
            $this->assertNull($answer->fresh()->response);
        }
    }

    public function test_the_schedule_submits_what_was_saved_when_time_runs_out(): void
    {
        $ends = $this->start($this->quiz(['time_limit_minutes' => 10]));
        $this->answerAll($ends);
        $running = $this->start($this->quiz(['time_limit_minutes' => 60]));
        $unlimited = $this->start($this->quiz());
        $expected = now()->addMinutes(10);

        $this->travel(15)->minutes();
        $event = collect(app(Schedule::class)->events())->firstWhere('description', 'submit-expired-quiz-attempts');
        $this->assertSame('* * * * *', $event?->expression);
        $event->run(app());

        $this->assertSame(AttemptStatus::Graded, $ends->fresh()->status);
        $this->assertEquals($expected, $ends->fresh()->submitted_at);
        $this->assertEquals(4, $ends->answers()->sum('points'));
        $this->assertSame(AttemptStatus::InProgress, $running->fresh()->status);
        $this->assertSame(AttemptStatus::InProgress, $unlimited->fresh()->status);
        $this->assertSame(0, Attempts::expireOverdue());
    }

    public function test_an_open_attempt_ends_when_the_quiz_is_closed_or_the_course_ends_early(): void
    {
        $quiz = $this->quiz();
        $first = $this->start($quiz);
        $quiz->update(['closes_at' => now()->addMinute()]);

        $this->assertSame(0, Attempts::expireOverdue());
        $this->travel(1)->minutes();
        $this->assertSame(1, Attempts::expireOverdue());
        $this->assertSame(AttemptStatus::Graded, $first->fresh()->status);

        $second = $this->start($this->quiz());
        $this->course->update(['ends_at' => now()]);
        $this->assertSame(1, Attempts::expireOverdue());
        $this->assertSame(AttemptStatus::Graded, $second->fresh()->status);
    }

    public function test_attempts_in_a_deleted_quiz_wait_until_it_is_restored(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10]);
        $attempt = $this->start($quiz);
        $quiz->delete();
        $this->travel(11)->minutes();

        $this->assertSame(0, Attempts::expireOverdue());
        $quiz->restore();
        $this->assertSame(1, Attempts::expireOverdue());
        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
    }

    public function test_the_grace_period_lets_a_student_submit_but_not_change_answers(): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10, 'time_expiry_action' => 'grace', 'grace_seconds' => 600]));
        $answer = $attempt->answers()->first();
        Attempts::save($answer, ['selected' => ['a1']]);

        $this->travel(15)->minutes();
        $this->assertSame(0, Attempts::expireOverdue());
        $this->assertTrue(Attempts::late($attempt->fresh()));

        try {
            Attempts::save($answer, ['selected' => ['a2']]);
            $this->fail('An answer was saved in the grace period.');
        } catch (AuthorizationException) {
            $this->assertSame(['selected' => ['a1']], $answer->fresh()->response);
        }

        Attempts::submit($attempt->fresh());
        $this->assertSame(AttemptStatus::Graded, $attempt->fresh()->status);
        $this->assertEquals(1, $attempt->answers()->sum('points'));
    }

    /** @return array<string, array{0: array<string, mixed>}> */
    public static function rulesThatNeedASubmit(): array
    {
        return [
            'grace period over' => [['time_expiry_action' => 'grace', 'grace_seconds' => 60]],
            'no grace' => [['time_expiry_action' => 'abandon']],
        ];
    }

    /** @param  array<string, mixed>  $rule */
    #[DataProvider('rulesThatNeedASubmit')]
    public function test_an_attempt_that_was_not_submitted_in_time_does_not_count(array $rule): void
    {
        $attempt = $this->start($this->quiz(['time_limit_minutes' => 10, 'max_attempts' => 1, ...$rule], ['completion_rule' => 'submitted']));
        $this->answerAll($attempt);

        $this->travel(12)->minutes();
        $this->assertSame(1, Attempts::expireOverdue());

        $this->assertSame(AttemptStatus::Abandoned, $attempt->fresh()->status);
        $this->assertSame(0, Grade::count());
        $this->assertSame(0, $attempt->activity->completions()->count());

        $this->expectException(AuthorizationException::class); // it still used up the only attempt
        $this->start($attempt->activity->fresh());
    }

    public function test_a_password_is_needed_and_guesses_are_limited(): void
    {
        $quiz = $this->quiz(['password' => 'open sesame']);

        foreach (range(1, 10) as $try) {
            $this->assertPasswordRefused($quiz, $try === 1 ? null : 'wrong', 'not the password');
        }

        $this->assertPasswordRefused($quiz, 'open sesame', 'Too many tries');
        $this->travel(61)->seconds();
        $this->assertTrue(Attempts::start($quiz, $this->student, 'open sesame')->exists);

        // Coming back to an attempt that runs needs no password.
        $this->assertTrue(Attempts::start($quiz, $this->student)->exists);
    }

    public function test_an_ordering_question_never_starts_in_the_right_order(): void
    {
        $version = new QuestionVersion(['type' => 'ordering', 'text' => 'Sort', 'content' => ['items' => [['id' => 'i1', 'text' => 'a'], ['id' => 'i2', 'text' => 'b']]], 'answer_key' => ['order' => ['i1', 'i2']]]);

        foreach (range(1, 10) as $try) {
            $this->assertSame(['i2', 'i1'], array_column(AttemptQuestions::snapshot($version)['question']['items'], 'id'));
        }
    }

    public function test_a_student_waits_between_attempts(): void
    {
        $quiz = $this->quiz(['max_attempts' => null, 'delay_first_seconds' => 3600, 'delay_later_seconds' => 7200]);
        $refusal = fn () => Attempts::refusal($quiz, $this->student, $quiz->attempts()->orderBy('number')->get());

        Attempts::submit($this->start($quiz));
        $this->assertStringContainsString('You must wait until', $refusal());
        $this->travel(61)->minutes();
        $this->assertNull($refusal());

        Attempts::submit($this->start($quiz));
        $this->travel(61)->minutes();
        $this->assertStringContainsString('You must wait until', $refusal());
        $quiz->update(['closes_at' => now()->addMinutes(30)]);
        $this->assertStringContainsString('closes before your waiting time is over', $refusal());
        $quiz->update(['closes_at' => null]);
        $this->travel(60)->minutes();
        $this->assertNull($refusal());
    }

    public function test_an_attempt_can_build_on_the_last_one(): void
    {
        $quiz = $this->quiz(['max_attempts' => null, 'builds_on_last' => true]);
        $first = $this->finished($quiz);
        $second = $this->start($quiz);

        $this->assertSame($first->answers()->pluck('response')->all(), $second->answers()->pluck('response')->all());
        $this->assertSame([null], $second->answers()->pluck('points')->unique()->all());
        $this->assertSame([null], $second->answers()->pluck('state')->unique()->all());
    }

    public function test_an_override_changes_the_limits_of_one_student(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10, 'max_attempts' => 1, 'password' => 'theirs'], ['closes_at' => now()->subHour()]);
        QuizOverride::factory()->for($quiz)->for($this->student)->create([
            'closes_at' => now()->addDay(), 'time_limit_minutes' => 0, 'max_attempts' => 2, 'password' => 'mine',
        ]);
        $quiz = $quiz->fresh();

        $this->assertPasswordRefused($quiz, 'theirs', 'not the password');
        $attempt = Attempts::start($quiz, $this->student, 'mine');

        $this->assertEquals(now()->addDay(), $attempt->expires_at);
        $this->expectException(AuthorizationException::class);
        $this->start($quiz, $this->member(CourseRole::Student));
    }

    public function test_the_kindest_group_override_counts_and_a_personal_one_wins(): void
    {
        $quiz = $this->quiz(['time_limit_minutes' => 10, 'max_attempts' => 1]);

        foreach ([[20, 0], [30, 5]] as [$minutes, $attempts]) {
            $group = Group::factory()->for($this->course)->create();
            Groups::add($group, [$this->student->id]);
            QuizOverride::factory()->for($quiz)->create(['user_id' => null, 'group_id' => $group->id, 'time_limit_minutes' => $minutes, 'max_attempts' => $attempts]);
        }

        $limits = Limits::for($quiz->fresh(), $this->student->fresh());
        $this->assertSame(30, $limits->minutes);
        $this->assertNull($limits->attempts);

        QuizOverride::factory()->for($quiz)->for($this->student)->create(['time_limit_minutes' => 5]);
        $limits = Limits::for($quiz->fresh(), $this->student->fresh());
        $this->assertSame(5, $limits->minutes);
        $this->assertNull($limits->attempts);

        // Another student is in no group.
        $this->assertSame(10, Limits::for($quiz->fresh(), $this->member(CourseRole::Student))->minutes);
    }

    public function test_deleting_a_group_frees_its_override(): void
    {
        $group = Group::factory()->for($this->course)->create();
        QuizOverride::factory()->for($this->quiz())->create(['user_id' => null, 'group_id' => $group->id, 'max_attempts' => 3]);

        $this->assertTrue(Groups::delete($group));
        $this->assertSame(0, QuizOverride::count());
    }

    private function assertPasswordRefused(Activity $quiz, ?string $password, string $message): void
    {
        try {
            Attempts::start($quiz, $this->student, $password);
            $this->fail('An attempt was started with a wrong password.');
        } catch (ValidationException $e) {
            $this->assertStringContainsString($message, $e->errors()['password'][0]);
        }
    }
}
