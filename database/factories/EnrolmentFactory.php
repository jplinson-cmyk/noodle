<?php

namespace Database\Factories;

use App\Enums\CourseRole;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Enrolment> */
class EnrolmentFactory extends Factory
{
    /** An active student. */
    public function definition(): array
    {
        return [
            'course_id' => Course::factory(),
            'user_id' => User::factory(),
            'role' => CourseRole::Student,
        ];
    }

    public function teacher(): static
    {
        return $this->state(['role' => CourseRole::Teacher]);
    }

    public function assistant(): static
    {
        return $this->state(['role' => CourseRole::Assistant]);
    }

    public function ended(): static
    {
        return $this->state(['ended_at' => now()->subDay()]);
    }
}
