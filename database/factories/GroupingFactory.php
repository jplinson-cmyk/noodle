<?php

namespace Database\Factories;

use App\Models\Course;
use App\Models\Grouping;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Grouping> */
class GroupingFactory extends Factory
{
    public function definition(): array
    {
        return [
            'course_id' => Course::factory(),
            'name' => fake()->unique()->bothify('Grouping ??###'),
        ];
    }
}
