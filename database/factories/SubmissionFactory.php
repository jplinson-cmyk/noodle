<?php

namespace Database\Factories;

use App\Enums\SubmissionStatus;
use App\Models\Activity;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Submission> */
class SubmissionFactory extends Factory
{
    /** A draft. */
    public function definition(): array
    {
        return [
            'activity_id' => Activity::factory()->assignment(),
            'user_id' => User::factory(),
            'status' => SubmissionStatus::Draft,
            'body' => fake()->paragraph(),
            'modified_at' => fn (array $values) => $values['submitted_at'] ?? now(),
        ];
    }

    public function submitted(): static
    {
        return $this->state(['status' => SubmissionStatus::Submitted, 'submitted_at' => now()]);
    }

    public function marked(): static
    {
        return $this->state(['status' => SubmissionStatus::Marked, 'submitted_at' => now()]);
    }
}
