<?php

namespace App\Quizzes\Taking;

use App\Models\QuizAttempt;
use App\Models\User;
use App\Quizzes\ReviewOptions;

/** What one person may see of an attempt right now: the quiz's review grid, their own closing date, and whether marks are out. */
final class Shown
{
    /** @return array<string, bool> by ReviewOptions::WHAT */
    public static function to(User $viewer, QuizAttempt $attempt): array
    {
        $activity = $attempt->activity;

        if ($viewer->canMark($activity->course)) {
            return array_fill_keys(ReviewOptions::WHAT, true);
        }

        // Every part of the grid can give the mark away, so none of it comes before the marks are released, to all or to this student.
        // Only their own grade is loaded, and once for a whole list of attempts.
        $item = $activity->gradeItem?->loadMissing(['grades' => fn ($grades) => $grades->where('user_id', $attempt->user_id)]);

        if (! $item?->is_visible || $item->grades->where('user_id', $attempt->user_id)->contains('is_hidden', true)) {
            return array_fill_keys(ReviewOptions::WHAT, false);
        }

        $personal = (clone $activity)->forceFill(['closes_at' => Limits::for($activity, $attempt->user)->closesAt]);

        return ReviewOptions::for((clone $attempt)->setRelation('activity', $personal)->setRelation('quiz', $activity->quiz));
    }
}
