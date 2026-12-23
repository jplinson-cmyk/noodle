<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\Discussion;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Discussion> */
class DiscussionFactory extends Factory
{
    /** Has no posts; add the opening one with Post::factory()->for($discussion). */
    public function definition(): array
    {
        return [
            'activity_id' => Activity::factory()->forum(),
            'user_id' => User::factory(),
            'title' => fake()->sentence(4),
            'last_post_at' => now(),
        ];
    }

    public function pinned(): static
    {
        return $this->state(['is_pinned' => true]);
    }

    public function locked(): static
    {
        return $this->state(['is_locked' => true]);
    }
}
