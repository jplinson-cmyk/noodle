<?php

namespace Database\Factories;

use App\Models\SitePolicy;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<SitePolicy> */
class SitePolicyFactory extends Factory
{
    public function definition(): array
    {
        return [
            'title' => fake()->unique()->sentence(3),
            'body' => fake()->paragraph(),
            'status' => 'active',
        ];
    }
}
