<?php

namespace App\Personal;

use App\Models\Activity;
use App\Models\AssignmentOverride;
use App\Models\QuizOverride;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;

/**
 * Overridden dates of one student, for all activities in two queries.
 * The same rule as App\Assignments\Dates and App\Quizzes\Taking\Limits, which each look at one activity.
 */
final readonly class OwnDates
{
    /** @param  Collection<int, Collection<int, AssignmentOverride|QuizOverride>>  $overrides  by activity id */
    private function __construct(private Collection $overrides) {}

    public static function of(User $user): self
    {
        $mine = fn (Builder $override) => $override->where('user_id', $user->id)->orWhereIn('group_id', $user->groups->modelKeys());

        return new self(AssignmentOverride::where($mine)->get()->toBase()->concat(QuizOverride::where($mine)->get())->groupBy('activity_id'));
    }

    /** @return list<int> */
    public function activityIds(): array
    {
        return $this->overrides->keys()->all();
    }

    /** Puts the student's dates on this loaded copy. It is for showing only: never save it. */
    public function apply(Activity $activity): Activity
    {
        [$own, $groups] = ($this->overrides->get($activity->id) ?? collect())->partition(fn ($override) => $override->user_id !== null);

        // In several groups the kinder date counts.
        foreach (['opens_at' => 'min', 'due_at' => 'max', 'closes_at' => 'max'] as $field => $kinder) {
            $activity->{$field} = $own->first()?->{$field} ?? $groups->pluck($field)->filter()->{$kinder}() ?? $activity->{$field};
        }

        return $activity;
    }
}
