<?php

namespace Database\Factories;

use App\Models\GradeItem;
use App\Models\Quiz;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Quiz> */
class QuizFactory extends Factory
{
    public function definition(): array
    {
        return ['activity_id' => fn () => ActivityFactory::bare('quiz')];
    }

    public function configure(): static
    {
        return $this->afterCreating(
            fn (Quiz $quiz) => GradeItem::factory()->create(['activity_id' => $quiz->activity_id])
        );
    }
}
