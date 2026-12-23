<?php

namespace Database\Factories;

use App\Models\Course;
use App\Models\QuestionCategory;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<QuestionCategory> */
class QuestionCategoryFactory extends Factory
{
    public function definition(): array
    {
        return ['course_id' => Course::factory(), 'name' => fake()->unique()->words(3, true)];
    }
}
