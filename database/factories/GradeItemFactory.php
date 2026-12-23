<?php

namespace Database\Factories;

use App\Models\Activity;
use App\Models\Course;
use App\Models\GradeItem;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<GradeItem> */
class GradeItemFactory extends Factory
{
    /** A manual item, unless given an activity. */
    public function definition(): array
    {
        return [
            'activity_id' => null,
            'course_id' => fn (array $item) => Activity::find($item['activity_id'])->course_id ?? Course::factory(),
            'title' => fn (array $item) => $item['activity_id'] ? null : 'Paper exam',
            'position' => fn (array $item) => GradeItem::where('course_id', $item['course_id'])->max('position') + 1,
        ];
    }

    public function hidden(): static
    {
        return $this->state(['is_visible' => false]);
    }
}
