<?php

namespace Tests\Feature\QuizTaking;

use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Question;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Quizzes\Attempts;
use App\Quizzes\ReviewOptions;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Livewire\Features\SupportTesting\Testable;
use Tests\TestCase;

abstract class QuizTakingTestCase extends TestCase
{
    use RefreshDatabase;

    protected Course $course;

    protected User $student;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->freezeSecond();

        $this->course = Course::factory()->create();
        $this->student = $this->member(CourseRole::Student);
    }

    protected function member(CourseRole $role): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create();
    }

    protected function person(string $who): User
    {
        return match ($who) {
            'admin' => User::factory()->admin()->create(),
            'manager' => User::factory()->manager()->create(),
            'outsider' => User::factory()->create(),
            'former student' => tap($this->member(CourseRole::Student), fn (User $user) => $user->enrolments()->update(['ended_at' => now()]))->fresh(),
            default => $this->member(CourseRole::from($who)),
        };
    }

    /**
     * A quiz with one question of each type: choice, choices, short, number, essay. All on one page, or one on each.
     *
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $activity
     */
    protected function quiz(array $settings = [], array $activity = [], bool $essay = false, bool $pages = false): Activity
    {
        $quiz = Activity::factory()->for($this->course)->quiz($settings)->create($activity);

        $factory = Question::factory();
        $factory->version(['general_feedback' => 'EXPLANATION-SECRET'])->inQuiz($quiz, [])->create();
        $factory->multipleChoice()->inQuiz($quiz, ['page' => $pages ? 2 : 1])->create();
        $factory->shortAnswer()->version(['answer_key' => ['accepted' => ['ACCEPTED-SECRET']]])->inQuiz($quiz, ['page' => $pages ? 3 : 1])->create();
        $factory->numeric()->version(['answer_key' => ['value' => 98765.4321, 'tolerance' => 0.0123]])->inQuiz($quiz, ['page' => $pages ? 4 : 1])->create();

        if ($essay) {
            $factory->essay()->inQuiz($quiz, ['page' => $pages ? 5 : 1])->create();
        }

        return $quiz->fresh();
    }

    protected function start(Activity $quiz, ?User $student = null): QuizAttempt
    {
        return Attempts::start($quiz, $student ?? $this->student);
    }

    /** Answers everything correctly except an essay, straight through the service. */
    protected function answerAll(QuizAttempt $attempt): void
    {
        foreach ($attempt->answers()->get() as $answer) {
            Attempts::save($answer, match ($answer->question['type']) {
                'single_choice' => ['selected' => ['a1']],
                'multiple_choice' => ['selected' => ['a1', 'a2']],
                'short_answer' => ['text' => 'accepted-secret'],
                'numeric' => ['text' => '98765.43'],
                'essay' => ['text' => 'Because the axis is tilted.'],
            });
        }
    }

    /** An attempt with everything answered correctly and submitted. */
    protected function finished(Activity $quiz, ?User $student = null): QuizAttempt
    {
        $attempt = $this->start($quiz, $student);
        $this->answerAll($attempt);
        Attempts::submit($attempt);

        return $attempt->fresh();
    }

    protected function answer(QuizAttempt $attempt, string $type): QuizAnswer
    {
        return $attempt->answers()->get()->firstWhere('question.type', $type);
    }

    /**
     * A review grid with only these parts on, in these columns.
     *
     * @param  list<string>  $what
     * @param  list<string>  $when
     * @return array<string, array<string, bool>>
     */
    protected function grid(array $what, array $when = ['immediately', 'open', 'closed']): array
    {
        $grid = [];

        foreach (ReviewOptions::WHEN as $column) {
            foreach (ReviewOptions::WHAT as $part) {
                $grid[$column][$part] = in_array($column, $when, true) && in_array($part, $what, true);
            }
        }

        return $grid;
    }

    /** Everything the browser receives from a component: snapshot, effects and HTML. */
    protected function payload(Testable $component): string
    {
        return json_encode([$component->snapshot, $component->effects], JSON_THROW_ON_ERROR).$component->html();
    }

    /** Only a marker or a later review may see these. */
    protected function assertNoSecrets(string $payload): void
    {
        foreach (['EXPLANATION-SECRET', 'ACCEPTED-SECRET', '98765.4321', '0.0123', 'answer_key', 'explanation', 'tolerance', '"correct', 'correct&quot;', 'correct\\"'] as $secret) {
            $this->assertStringNotContainsString($secret, $payload);
        }
    }
}
