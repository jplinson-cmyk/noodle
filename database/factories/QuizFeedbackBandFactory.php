<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\QuizFeedbackBand;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<QuizFeedbackBand> */
class QuizFeedbackBandFactory extends Factory
{
    public function definition(): array
    {
        return ['activity_id' => Activity::factory()->quiz(), 'min_percent' => 0, 'text' => 'Read the chapter again.'];
    }
}
