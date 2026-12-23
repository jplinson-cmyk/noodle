<?php

namespace Database\Factories;

use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Grade> */
class GradeFactory extends Factory
{
    public function definition(): array
    {
        return [
            'grade_item_id' => GradeItem::factory(),
            'user_id' => User::factory(),
            'points' => 70,
        ];
    }
}
