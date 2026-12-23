<?php

namespace Database\Factories;

use App\Models\Question;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Models\QuizSlot;
use App\Quizzes\AttemptQuestions;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<QuizAnswer> */
class QuizAnswerFactory extends Factory
{
    /** An unanswered snapshot. Pass question_id to choose the question; its latest version is copied, unshuffled. */
    public function definition(): array
    {
        $attempt = fn (array $answer) => QuizAttempt::whereKey($answer['quiz_attempt_id'])->firstOrFail();
        $version = fn (array $answer) => Question::whereKey($answer['question_id'])->firstOrFail()->latestVersion;
        $slot = fn (array $answer) => QuizSlot::where('activity_id', $attempt($answer)->activity_id)->where('question_id', $answer['question_id'])->first();

        return [
            'quiz_attempt_id' => QuizAttempt::factory(),
            'question_id' => fn (array $answer) => Question::factory()->inQuiz($attempt($answer)->activity)->create()->id,
            'position' => fn (array $answer) => QuizAnswer::where('quiz_attempt_id', $answer['quiz_attempt_id'])->max('position') + 1,
            'slot' => fn (array $answer) => $slot($answer)?->position,
            'question' => fn (array $answer) => AttemptQuestions::snapshot($version($answer))['question'],
            'answer_key' => fn (array $answer) => AttemptQuestions::snapshot($version($answer))['answer_key'],
            'max_points' => fn (array $answer) => $slot($answer)->mark ?? $version($answer)->default_mark,
        ];
    }
}
