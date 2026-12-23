<?php

namespace Database\Factories;

use App\Models\Wiki;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Wiki> */
class WikiFactory extends Factory
{
    public function definition(): array
    {
        return ['activity_id' => fn () => ActivityFactory::bare('wiki'), 'first_page' => 'Home'];
    }
}
