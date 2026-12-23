<?php

namespace Database\Factories;

use App\Models\Book;
use App\Models\BookChapter;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<BookChapter> */
class BookChapterFactory extends Factory
{
    public function definition(): array
    {
        return [
            'activity_id' => fn () => Book::factory()->create()->activity_id,
            'title' => fake()->sentence(3),
            'body' => fake()->paragraph(),
            'position' => fn (array $own) => BookChapter::where('activity_id', $own['activity_id'])->count(),
        ];
    }

    public function sub(): static
    {
        return $this->state(['is_subchapter' => true]);
    }

    public function hidden(): static
    {
        return $this->state(['is_hidden' => true]);
    }
}
