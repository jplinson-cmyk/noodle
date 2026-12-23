<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\QuizSection;
use Illuminate\Database\Eloquent\Factories\Factory;

/** A further section. Every quiz already has a first one. @extends Factory<QuizSection> */
class QuizSectionFactory extends Factory
{
    public function definition(): array
    {
        return [
            'activity_id' => Activity::factory()->quiz(),
            'heading' => fake()->words(2, true),
            'position' => fn (array $section) => QuizSection::where('activity_id', $section['activity_id'])->max('position') + 1,
        ];
    }
}
