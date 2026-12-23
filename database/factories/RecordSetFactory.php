<?php

namespace Database\Factories;

use App\Models\RecordSet;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<RecordSet> */
class RecordSetFactory extends Factory
{
    public function definition(): array
    {
        return ['activity_id' => fn () => ActivityFactory::bare('database')];
    }
}
