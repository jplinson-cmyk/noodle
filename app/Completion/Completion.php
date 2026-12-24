<?php

namespace App\Completion;

use App\Activities\ActivityTypes;
use App\Activities\MissingType;
use App\Availability\Availability;
use App\Availability\Facts;
use App\Courses\CheckCompletion;
use App\Courses\CourseCompletion;
use App\Enums\CompletionRule;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Grade;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/** The only writer of activity_completions. Finishing the whole course is CourseCompletion's job. */
final class Completion
{
    /** @param string $fact viewed, submitted, graded, passed or manual. Ignored unless it is what the activity asks for. */
    public static function record(Activity $activity, User $user, string $fact): void
    {
        if ($activity->completion_rule !== CompletionRule::from($fact)
            || ! $activity->course->tracksCompletion() || ! $user->learnsIn($activity->course)) {
            return;
        }

        ActivityCompletion::firstOrCreate(
            ['activity_id' => $activity->id, 'user_id' => $user->id],
            ['completed_at' => now()],
        );

        CourseCompletion::evaluate($activity->course, $user);
    }

    /** What staff set by hand stays until staff take it back. */
    public static function forget(Activity $activity, User $user): void
    {
        if (ActivityCompletion::where('activity_id', $activity->id)->where('user_id', $user->id)->whereNull('set_by')->delete()) {
            Facts::forget(); // deleting in one query fires no events
            CourseCompletion::evaluate($activity->course, $user);
        }
    }

    /** Call this when a grade, or its release, changes. Only a mark the student can see finishes "receive a grade". */
    public static function graded(Grade $grade): void
    {
        $item = $grade->gradeItem;

        if ($item?->activity?->completion_rule === CompletionRule::Graded) {
            $item->is_visible && ! $grade->is_hidden && $grade->points !== null
                ? self::record($item->activity, $grade->user, 'graded')
                : self::forget($item->activity, $grade->user);
        }
    }

    /**
     * Call this after the completion rule changes: what people already did is measured against the new rule.
     * Only a tick made under the manual rule is a tick, so becoming manual starts everyone again. What staff set by hand stays.
     */
    public static function recheck(Activity $activity): void
    {
        $type = ActivityTypes::for($activity);

        // Without its add-on nobody can tell who did the work, and completions would be deleted that were right.
        if ($type instanceof MissingType) {
            return;
        }

        $still = match ($activity->completion_rule) {
            CompletionRule::None, CompletionRule::Manual => [],
            // Page views are not kept for ever, but whoever handed something in has seen the activity.
            CompletionRule::Viewed => [
                ...AuditEvent::where('name', 'activity.viewed')->where('subject_type', $activity->getMorphClass())
                    ->where('subject_id', $activity->id)->whereNotNull('user_id')->distinct()->pluck('user_id'),
                ...$type->submitters($activity),
            ],
            CompletionRule::Submitted => $type->submitters($activity),
            CompletionRule::Graded => $activity->gradeItem?->is_visible
                ? $activity->gradeItem->grades()->whereNotNull('points')->where('is_hidden', false)->pluck('user_id')->all() : [],
            CompletionRule::Passed => $activity->gradeItem?->grades()->pluck('user_id')->all() ?? [],
        };

        DB::transaction(function () use ($activity, $still) {
            $activity->completions()->whereNotIn('user_id', $still)->whereNull('set_by')->delete();
            Facts::forget();

            // Finishing the course is worked out once for everyone, in the background.
            CheckCompletion::dispatch($activity->course);

            if ($activity->completion_rule === CompletionRule::Passed) {
                // The gradebook decides who passed, because it knows which marks are released.
                $activity->gradeItem && GradeBook::recheckCompletion($activity->gradeItem);

                return;
            }

            User::whereIn('id', array_diff($still, $activity->completions()->pluck('user_id')->all()))->with('enrolments')->get()
                ->each(fn (User $user) => self::record($activity, $user, $activity->completion_rule->value));
        });
    }

    /** Without what "Restrict access" keeps this person from knowing about. @return array{completed: int, tracked: int} */
    public static function progress(Course $course, User $user): array
    {
        if (! $course->tracksCompletion()) {
            return ['completed' => 0, 'tracked' => 0];
        }

        $tracked = Activity::query()
            ->where('course_id', $course->id)
            ->where('completion_rule', '!=', CompletionRule::None)
            ->visibleToStudents()
            ->get(['id', 'course_id', 'section_id'])
            ->filter(fn (Activity $activity) => Availability::check($activity, $user)->shown)
            ->pluck('id');

        return [
            'completed' => ActivityCompletion::whereIn('activity_id', $tracked)->where('user_id', $user->id)->count(),
            'tracked' => $tracked->count(),
        ];
    }
}
