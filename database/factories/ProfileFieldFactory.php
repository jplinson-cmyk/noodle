<?php

namespace Database\Factories;

use App\Models\ProfileField;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<ProfileField> */
class ProfileFieldFactory extends Factory
{
    public function definition(): array
    {
        return [
            'shortname' => fake()->unique()->lexify('field_????'),
            'name' => fake()->words(2, true),
            'type' => 'text',
        ];
    }
}
