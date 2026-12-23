<?php

namespace Database\Factories;

use App\Models\Category;
use App\Models\Course;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Course> */
class CourseFactory extends Factory
{
    /** A published course that has started, with no sections. */
    public function definition(): array
    {
        return [
            'category_id' => Category::factory(),
            'title' => fake()->sentence(3),
            'code' => fake()->unique()->bothify('???-#####'),
            'summary' => fake()->sentence(),
            'is_published' => true,
        ];
    }

    public function unpublished(): static
    {
        return $this->state(['is_published' => false]);
    }

    public function notStarted(): static
    {
        return $this->state(['starts_at' => now()->addWeek()]);
    }

    public function ended(): static
    {
        return $this->state(['starts_at' => now()->subMonths(3), 'ends_at' => now()->subDay()]);
    }
}
