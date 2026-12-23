<?php

namespace App\Quizzes\Reports;

use App\Audit\Audit;
use App\Enums\AttemptStatus;
use App\Models\QuizAnswer;
use App\Models\User;
use App\Quizzes\AttemptGrader;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/** A person's mark and comment for one answer. An empty mark goes back to the automatic one. */
class MarkAnswer
{
    /** @return array<int, mixed> validation rules for the mark */
    public static function rules(QuizAnswer $answer): array
    {
        return [
            // An essay has no automatic mark to go back to.
            $answer->marked_by && $answer->question['type'] === 'essay' ? 'required' : 'nullable',
            'numeric', 'decimal:0,2', 'min:0', 'max:'.(float) $answer->max_points,
        ];
    }

    /** The mark as a person reads and types it. "2.50" and "2.5" are the same mark. */
    public static function shown(string|float|null $points): string
    {
        return blank($points) ? '' : (string) round((float) $points, 2);
    }

    public function __invoke(QuizAnswer $answer, ?string $points, ?string $comment, User $marker): void
    {
        $attempt = $answer->attempt;
        Gate::forUser($marker)->authorize('mark', $attempt);
        abort_unless(in_array($attempt->status, [AttemptStatus::Submitted, AttemptStatus::Graded], true), 404);

        DB::transaction(function () use ($answer, $points, $comment, $marker, $attempt) {
            AttemptGrader::hold($attempt);
            $answer->feedback = blank($comment) ? null : trim($comment);

            // Only a changed mark becomes a person's mark.
            if (blank($points)) {
                $answer->points = $answer->marked_by = null;
            } elseif (self::shown($points) !== self::shown($answer->points)) {
                $answer->points = $points;
                $answer->marked_by = $marker->id;
            }

            if ($answer->isDirty()) {
                $answer->save();
                Audit::log('answer.marked', $attempt, $attempt->activity->course, ['question' => $answer->position, 'points' => $answer->points]);
            }

            AttemptGrader::grade($attempt);
        });
    }
}
