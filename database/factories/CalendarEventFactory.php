<?php

namespace Database\Factories;

use App\Models\CalendarEvent;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<CalendarEvent> */
class CalendarEventFactory extends Factory
{
    public function definition(): array
    {
        return [
            'type' => 'user',
            'user_id' => User::factory(),
            'title' => fake()->sentence(3),
            'starts_at' => now()->addDay(),
        ];
    }
}
