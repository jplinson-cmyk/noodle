<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\QuizOverride;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<QuizOverride> */
class QuizOverrideFactory extends Factory
{
    public function definition(): array
    {
        return ['activity_id' => Activity::factory()->quiz(), 'user_id' => User::factory()];
    }
}
