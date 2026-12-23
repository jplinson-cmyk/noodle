<?php

namespace Database\Factories;

use App\Models\Assignment;
use App\Models\GradeItem;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Assignment> */
class AssignmentFactory extends Factory
{
    public function definition(): array
    {
        return ['activity_id' => fn () => ActivityFactory::bare('assignment')];
    }

    public function configure(): static
    {
        return $this->afterCreating(
            fn (Assignment $assignment) => GradeItem::factory()->create(['activity_id' => $assignment->activity_id])
        );
    }
}
