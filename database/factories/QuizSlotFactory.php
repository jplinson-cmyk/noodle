<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuizSection;
use App\Models\QuizSlot;
use Illuminate\Database\Eloquent\Factories\Factory;

/** The next place in a quiz, in its last section, on page 1. @extends Factory<QuizSlot> */
class QuizSlotFactory extends Factory
{
    public function definition(): array
    {
        return [
            'activity_id' => Activity::factory()->quiz(),
            'question_id' => Question::factory(),
            'section_id' => fn (array $slot) => QuizSection::where('activity_id', $slot['activity_id'])->orderByDesc('position')->value('id'),
            'position' => fn (array $slot) => QuizSlot::where('activity_id', $slot['activity_id'])->max('position') + 1,
        ];
    }

    public function random(QuestionCategory $category): static
    {
        return $this->state(['question_id' => null, 'random_category_id' => $category->id]);
    }
}
