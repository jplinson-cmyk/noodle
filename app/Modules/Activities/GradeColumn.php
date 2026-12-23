<?php

namespace App\Modules\Activities;

use App\Enums\CompletionRule;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\GradeItem;
use Illuminate\Validation\ValidationException;

/** The gradebook column of an activity that only has a grade under some of its settings. */
final class GradeColumn
{
    /** Also when it is out of the gradebook, so the settings form remembers the maximum. */
    public static function find(Activity $activity): ?GradeItem
    {
        return $activity->gradeItem()->withTrashed()->first();
    }

    /** Back with its old grades, if it was taken out before. */
    public static function open(Activity $activity): GradeItem
    {
        $item = self::find($activity);
        $item?->trashed() && $item->restore();

        return GradeBook::itemFor($activity);
    }

    /** Takes the column out of the gradebook. Its grades are kept for when it comes back. */
    public static function close(Activity $activity, string $reason): void
    {
        if (in_array($activity->completion_rule, [CompletionRule::Graded, CompletionRule::Passed], true)) {
            throw ValidationException::withMessages(['completion_rule' => $reason]);
        }

        if ($item = GradeItem::where('activity_id', $activity->id)->first()) {
            GradeBook::deleteManualItem($item);
        }

        $activity->unsetRelation('gradeItem');
    }
}
