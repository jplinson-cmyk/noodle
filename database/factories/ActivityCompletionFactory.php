<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<ActivityCompletion> */
class ActivityCompletionFactory extends Factory
{
    public function definition(): array
    {
        return [
            'activity_id' => Activity::factory(),
            'user_id' => User::factory(),
            'completed_at' => now(),
        ];
    }
}
