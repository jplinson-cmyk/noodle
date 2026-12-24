<?php

namespace Addons\Tiles\Models;

use App\Models\Course;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** Whether a course shows its sections as tiles. Without a row it does not. */
#[Unguarded]
class CourseTiles extends Model
{
    protected $table = 'tiles_courses';

    protected function casts(): array
    {
        return ['is_on' => 'boolean'];
    }

    public static function areOn(Course $course): bool
    {
        return self::where('course_id', $course->id)->where('is_on', true)->exists();
    }
}
