<?php

namespace Tests\Feature\QuizAuthoring;

use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Grade;
use App\Models\Question;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Tests\TestCase;

abstract class QuizAuthoringTestCase extends TestCase
{
    use RefreshDatabase;

    protected Course $course;

    protected Activity $quiz;

    protected User $teacher;

    protected User $student;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();

        $this->course = Course::factory()->create();
        $this->quiz = Activity::factory()->for($this->course)->quiz()->create();
        $this->teacher = $this->person('teacher');
        $this->student = $this->person('student');
    }

    /** teacher, assistant, student, admin, manager or other */
    protected function person(string $role): User
    {
        $user = User::factory()->create();

        if (in_array($role, ['admin', 'manager'])) {
            $user->forceFill(['site_role' => $role])->save();
        } elseif ($role !== 'other') {
            Enrolment::factory()->create(['course_id' => $this->course->id, 'user_id' => $user->id, 'role' => $role]);
        }

        return $user;
    }

    /** @param  array<int, array<string, mixed>|null>  $responses  keyed by question id */
    protected function attempt(array $responses, string $state = 'submitted', ?User $student = null): QuizAttempt
    {
        $attempt = QuizAttempt::factory()->create([
            'activity_id' => $this->quiz->id,
            'user_id' => ($student ?? $this->student)->id,
            'status' => $state,
            'submitted_at' => $state === 'in_progress' ? null : now(),
        ]);

        foreach ($responses as $questionId => $response) {
            QuizAnswer::factory()->create([
                'quiz_attempt_id' => $attempt->id,
                'question_id' => $questionId,
                'response' => $response,
            ]);
        }

        return $attempt;
    }

    /**
     * A question in the bank and at the end of the quiz.
     *
     * @param  array<string, mixed>  $version  changes to its first version
     */
    protected function question(string $state = '', array $version = [], float $mark = 1): Question
    {
        $factory = Question::factory()->inQuiz($this->quiz, ['mark' => $mark]);
        $factory = $state ? $factory->{$state}() : $factory;

        return ($version ? $factory->version($version) : $factory)->create();
    }

    protected function gradeOf(User $student): ?Grade
    {
        return Grade::where('user_id', $student->id)
            ->whereRelation('gradeItem', 'activity_id', $this->quiz->id)
            ->first();
    }
}
