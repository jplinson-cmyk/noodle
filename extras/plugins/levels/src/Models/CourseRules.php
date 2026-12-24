<?php

namespace Addons\Levels\Models;

use App\Models\Course;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** What gives points in one course, and how many a level takes. Without a row the course has no points. */
#[Unguarded]
class CourseRules extends Model
{
    public const int HIGHEST = 20;

    protected $table = 'levels_courses';

    protected $attributes = [
        'is_on' => false,
        'points_activity' => 20,
        'points_post' => 5,
        'posts_per_day' => 3,
        'points_course' => 100,
        'points_second_level' => 100,
        'ranking' => false,
    ];

    protected function casts(): array
    {
        return [
            'is_on' => 'boolean',
            'points_activity' => 'integer',
            'points_post' => 'integer',
            'posts_per_day' => 'integer',
            'points_course' => 'integer',
            'points_second_level' => 'integer',
            'ranking' => 'boolean',
        ];
    }

    public static function of(Course $course): self
    {
        return self::firstOrNew(['course_id' => $course->id]);
    }

    /** The points a level starts at. Each step takes a little more than the one before. */
    public static function startOf(int $level, int $secondLevel): int
    {
        return intdiv($secondLevel * ($level - 1) * $level, 2);
    }

    /** @return array{points: int, level: int, left: ?int, percent: int} left and percent are about the way to the next level; at the highest one left is null */
    public function standing(int $points): array
    {
        $level = 1;

        while ($level < self::HIGHEST && $points >= self::startOf($level + 1, $this->points_second_level)) {
            $level++;
        }

        if ($level === self::HIGHEST) {
            return ['points' => $points, 'level' => $level, 'left' => null, 'percent' => 100];
        }

        [$from, $to] = [self::startOf($level, $this->points_second_level), self::startOf($level + 1, $this->points_second_level)];

        // Rounded down, so the bar is not full while a point is missing.
        return ['points' => $points, 'level' => $level, 'left' => $to - $points, 'percent' => intdiv(($points - $from) * 100, $to - $from)];
    }
}
