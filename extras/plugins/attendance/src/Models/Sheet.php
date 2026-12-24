<?php

namespace Addons\Attendance\Models;

use Addons\Attendance\Status;
use App\Models\Activity;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** The settings of one attendance activity. Read them with Sheet::of(). */
#[Unguarded]
class Sheet extends Model
{
    protected $table = 'attendance_sheets';

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'points_present' => 2,
        'points_late' => 1,
        'points_absent' => 0,
        'graded' => false,
    ];

    protected function casts(): array
    {
        return [
            'points_present' => 'decimal:2',
            'points_late' => 'decimal:2',
            'points_absent' => 'decimal:2',
            'graded' => 'boolean',
        ];
    }

    /** An activity that was brought back may have no settings any more, and then it has the usual ones. */
    public static function of(Activity $activity): self
    {
        return self::firstOrNew(['activity_id' => $activity->id]);
    }

    /**
     * The points somebody has, as a share of what they could have. Null when nothing counts yet.
     *
     * @param  array<string, int>  $counts  how often somebody has each mark
     */
    public function percent(array $counts): ?float
    {
        unset($counts[Status::Excused->value]);

        $highest = array_sum($counts) * max((float) $this->points_present, (float) $this->points_late, (float) $this->points_absent);
        $points = array_sum(array_map(fn (int $times, string $status) => $times * (float) $this->{"points_{$status}"}, $counts, array_keys($counts)));

        return $highest > 0 ? round(100 * $points / $highest, 2) : null;
    }
}
