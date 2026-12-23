<?php

namespace Database\Factories;

use App\Models\Forum;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Forum> */
class ForumFactory extends Factory
{
    public function definition(): array
    {
        return ['activity_id' => fn () => ActivityFactory::bare('forum')];
    }

    public function announcements(): static
    {
        return $this->state(['students_can_start' => false]);
    }
}
