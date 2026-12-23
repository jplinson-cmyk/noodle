<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\Question;
use App\Models\QuestionCategory;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * A bank question with one version. To put it in a quiz as well:
 * Question::factory()->essay()->version(['text' => 'Why?'])->inQuiz($quiz, ['mark' => 4])->create()
 *
 * @extends Factory<Question>
 */
class QuestionFactory extends Factory
{
    public function definition(): array
    {
        return ['category_id' => QuestionCategory::factory(), 'type' => 'single_choice'];
    }

    /** A single choice question; a1 is right. */
    public function configure(): static
    {
        return $this->afterCreating(fn (Question $question) => $question->versions()->create([
            'type' => 'single_choice',
            'name' => 'Closest planet',
            'text' => 'Which planet is closest to the Sun?',
            'general_feedback' => 'Mercury orbits nearest to the Sun.',
            'content' => ['options' => [['id' => 'a1', 'text' => 'Mercury'], ['id' => 'a2', 'text' => 'Venus'], ['id' => 'a3', 'text' => 'Mars']], 'shuffle' => true, 'numbering' => 'abc'],
            'answer_key' => ['correct' => ['a1']],
        ]));
    }

    /** @param  array<string, mixed>  $attributes  changes to version 1: text, content, answer_key, general_feedback, default_mark, ... */
    public function version(array $attributes): static
    {
        return $this->afterCreating(function (Question $question) use ($attributes) {
            $question->versions()->first()->update($attributes);
            $question->update(['type' => $attributes['type'] ?? $question->type]);
        });
    }

    /** @param  array<string, mixed>  $slot  mark, page, section_id, ... */
    public function inQuiz(Activity $quiz, array $slot = []): static
    {
        return $this
            ->state(fn () => ['category_id' => QuestionCategory::defaultFor($quiz->course)])
            ->afterCreating(fn (Question $question) => QuizSlotFactory::new()->create(['activity_id' => $quiz->id, 'question_id' => $question->id, ...$slot]));
    }

    public function draft(): static
    {
        return $this->state(['status' => 'draft']);
    }

    /** The default, by name. */
    public function singleChoice(): static
    {
        return $this;
    }

    /** a1 and a2 are right, all or nothing. */
    public function multipleChoice(): static
    {
        return $this->version([
            'type' => 'multiple_choice',
            'name' => 'Planets',
            'text' => 'Which of these are planets?',
            'content' => ['options' => [['id' => 'a1', 'text' => 'Venus'], ['id' => 'a2', 'text' => 'Mars'], ['id' => 'a3', 'text' => 'The Moon']], 'shuffle' => true, 'numbering' => 'abc'],
            'answer_key' => ['correct' => ['a1', 'a2']],
            'general_feedback' => 'The Moon is a satellite of Earth.',
        ]);
    }

    public function trueFalse(): static
    {
        return $this->version([
            'type' => 'true_false',
            'name' => 'Earth and Sun',
            'text' => 'The Earth goes round the Sun.',
            'content' => ['options' => [['id' => 'true', 'text' => 'True'], ['id' => 'false', 'text' => 'False']]],
            'answer_key' => ['correct' => ['true'], 'feedback' => ['true' => 'Yes, once a year.', 'false' => 'Think about the year.']],
            'general_feedback' => null,
        ]);
    }

    public function shortAnswer(): static
    {
        return $this->version([
            'type' => 'short_answer',
            'name' => 'Capital of France',
            'text' => 'What is the capital of France?',
            'content' => null,
            'answer_key' => ['accepted' => ['Paris']],
            'general_feedback' => null,
        ]);
    }

    public function numeric(): static
    {
        return $this->version([
            'type' => 'numeric',
            'name' => 'Pi',
            'text' => 'What is pi to two decimal places?',
            'content' => null,
            'answer_key' => ['value' => 3.14, 'tolerance' => 0.01],
            'general_feedback' => null,
        ]);
    }

    public function essay(): static
    {
        return $this->version([
            'type' => 'essay',
            'name' => 'Seasons',
            'text' => 'Explain why the seasons change.',
            'content' => ['format' => 'editor', 'lines' => 10, 'required' => false],
            'answer_key' => null,
            'general_feedback' => null,
        ]);
    }

    /** Dog barks, cat meows. "Neighs" belongs to nothing. */
    public function matching(): static
    {
        return $this->version([
            'type' => 'matching',
            'name' => 'Animal sounds',
            'text' => 'Match each animal with its sound.',
            'content' => [
                'stems' => [['id' => 's1', 'text' => 'Dog'], ['id' => 's2', 'text' => 'Cat']],
                'options' => [['id' => 'o1', 'text' => 'Barks'], ['id' => 'o2', 'text' => 'Meows'], ['id' => 'o3', 'text' => 'Neighs']],
                'shuffle' => true,
            ],
            'answer_key' => ['pairs' => ['s1' => 'o1', 's2' => 'o2']],
            'general_feedback' => null,
        ]);
    }

    public function description(): static
    {
        return $this->version([
            'type' => 'description',
            'name' => 'Read this',
            'text' => 'Read the text before you go on.',
            'default_mark' => 0,
            'content' => null,
            'answer_key' => null,
            'general_feedback' => null,
        ]);
    }
}
