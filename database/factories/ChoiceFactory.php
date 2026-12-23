<?php

namespace Database\Factories;

use App\Models\Choice;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Choice> */
class ChoiceFactory extends Factory
{
    public function definition(): array
    {
        return ['activity_id' => fn () => ActivityFactory::bare('choice')];
    }

    /** @param  array<string, int>  $options  text => limit, 0 for none */
    public function offering(array $options): static
    {
        return $this->afterCreating(function (Choice $choice) use ($options) {
            foreach (array_keys($options) as $position => $text) {
                $choice->options()->create(['text' => $text, 'max_answers' => $options[$text], 'position' => $position]);
            }
        });
    }
}
