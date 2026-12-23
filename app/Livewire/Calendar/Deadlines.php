<?php

namespace App\Livewire\Calendar;

use App\Activities\ActivityTypes;
use App\Availability\Availability;
use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Enums\SubmissionStatus;
use App\Models\Activity;
use App\Models\Enrolment;
use App\Models\User;
use App\Personal\OwnDates;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Date;

/**
 * Due dates for the dashboard and calendar: only visible activities, in published courses the person is enrolled in.
 */
final class Deadlines
{
    /**
     * `local` is the due time in the person's own timezone. `overdue` is only ever true for a student who still has
     * something to do.
     *
     * @return Collection<int, array{activity: Activity, due_at: CarbonInterface, local: CarbonInterface, done: bool, overdue: bool, learner: bool}>
     */
    public static function between(User $user, CarbonInterface $from, CarbonInterface $to): Collection
    {
        $roles = $user->enrolments
            ->filter->isCurrent()
            ->mapWithKeys(fn (Enrolment $enrolment) => [$enrolment->course_id => $enrolment->role]);

        $dates = OwnDates::of($user);
        $groups = $user->groups->modelKeys();
        $own = fn (Builder|HasMany $work) => $work->current()->where(fn (Builder $by) => $by
            ->where(fn (Builder $alone) => $alone->whereBelongsTo($user)->whereNull('group_id'))
            ->orWhereIn('group_id', $groups));

        return Activity::query()
            ->visibleToStudents()
            ->whereIn('course_id', $roles->keys())
            ->whereNotIn('id', Availability::hiddenIds($user))
            ->where(fn (Builder $window) => $window
                ->whereBetween('due_at', [$from, $to])
                ->orWhereIn('id', $dates->activityIds())
                ->orWhereHas('submissions', fn (Builder $work) => $own($work)->whereBetween('extended_until', [$from, $to])))
            ->with([
                'course',
                'section',
                'submissions' => $own,
                'attempts' => fn ($own) => $own->whereBelongsTo($user)->whereNotNull('submitted_at'),
                'completions' => fn ($own) => $own->whereBelongsTo($user),
            ])
            ->get()
            ->map(fn (Activity $activity) => self::entry(
                $roles[$activity->course_id] === CourseRole::Student ? $dates->apply($activity) : $activity,
                $user,
                $roles[$activity->course_id],
            ))
            ->filter(fn (array $entry) => $entry['due_at']?->betweenIncluded($from, $to))
            ->sortBy('due_at')
            ->values();
    }

    /** @return array<string, mixed> */
    private static function entry(Activity $activity, User $user, CourseRole $role): array
    {
        $learner = $role === CourseRole::Student;
        $work = $learner ? $activity->submissions->first() : null;
        $due = $work?->extended_until ?? $activity->due_at;

        // Work sent back for another try is a new draft, so it is due again.
        $done = $learner && ($work
            ? $work->status !== SubmissionStatus::Draft
            : $activity->attempts->isNotEmpty() || $activity->completions->isNotEmpty() || self::handedIn($activity, $user));

        // A page with no completion rule never counts as done, so calling it overdue would be wrong for ever.
        $canBeDone = ($activity->course->tracksCompletion() && $activity->completion_rule !== CompletionRule::None) || ActivityTypes::get($activity->type)->graded();

        return [
            'activity' => $activity,
            'due_at' => $due,
            'local' => Date::parse(LocalTime::forInput($due ?? now(), $user)),
            'done' => $done,
            'overdue' => $learner && ! $done && $canBeDone && (bool) $due?->isPast(),
            'learner' => $learner,
        ];
    }

    /**
     * For types that keep work in their own tables, such as a choice or a workshop.
     * shortcut: one or two queries for each unfinished one with a date; let types answer for many activities at once when a course has dozens.
     */
    private static function handedIn(Activity $activity, User $user): bool
    {
        $type = ActivityTypes::get($activity->type);

        return ! in_array($activity->type, ['assignment', 'quiz'], true)
            && in_array('submitted', $type->completionRules(), true)
            && in_array($user->id, $type->submitters($activity));
    }
}
