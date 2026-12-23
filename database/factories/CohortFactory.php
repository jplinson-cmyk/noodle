<?php

namespace Database\Factories;

use App\Models\Cohort;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Cohort> */
class CohortFactory extends Factory
{
    public function definition(): array
    {
        return ['name' => fake()->unique()->bothify('Year ##??')];
    }
}
