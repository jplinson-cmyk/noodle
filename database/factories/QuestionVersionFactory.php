<?php

namespace Database\Factories;

use App\Models\Question;
use App\Models\QuestionVersion;
use Illuminate\Database\Eloquent\Factories\Factory;

/** The next version of a question. Question::factory() already makes version 1. @extends Factory<QuestionVersion> */
class QuestionVersionFactory extends Factory
{
    public function definition(): array
    {
        return [
            'question_id' => Question::factory(),
            'number' => fn (array $version) => QuestionVersion::where('question_id', $version['question_id'])->max('number') + 1,
            'type' => 'short_answer',
            'name' => 'Capital of France',
            'text' => 'What is the capital of France?',
            'answer_key' => ['accepted' => ['Paris']],
        ];
    }
}
