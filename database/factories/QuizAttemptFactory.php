<?php

namespace Database\Factories;

use App\Enums\AttemptStatus;
use App\Models\Activity;
use App\Models\QuizAttempt;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<QuizAttempt> */
class QuizAttemptFactory extends Factory
{
    /** In progress, with no time limit and no answers. */
    public function definition(): array
    {
        return [
            'activity_id' => Activity::factory()->quiz(),
            'user_id' => User::factory(),
            'number' => fn (array $attempt) => QuizAttempt::where('activity_id', $attempt['activity_id'])
                ->where('user_id', $attempt['user_id'])->max('number') + 1,
            'status' => AttemptStatus::InProgress,
            'started_at' => now(),
        ];
    }

    /** Handed in, with something left for a person to mark. */
    public function submitted(): static
    {
        return $this->state(['status' => AttemptStatus::Submitted, 'submitted_at' => now()]);
    }

    public function graded(): static
    {
        return $this->state(['status' => AttemptStatus::Graded, 'submitted_at' => now()]);
    }
}
