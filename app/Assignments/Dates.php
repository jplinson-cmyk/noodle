<?php

namespace App\Assignments;

use App\Models\Activity;
use App\Models\AssignmentOverride;
use App\Models\Submission;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * One student's own dates and attempts: the assignment's, changed by an override for one of their groups,
 * then by an override for them. An extension comes on top: it moves the due date and lifts the cut-off.
 */
final readonly class Dates
{
    private const FIELDS = ['opens_at', 'due_at', 'closes_at', 'max_attempts'];

    public function __construct(
        public ?CarbonInterface $opens,
        public ?CarbonInterface $due,
        public ?CarbonInterface $closes,
        public ?int $maxAttempts,
        public ?CarbonInterface $extended = null,
    ) {}

    public static function for(Activity $activity, User $student): self
    {
        return self::forMany($activity, [$student->id], collect([$student->id => Submissions::current($activity, $student)]))->get($student->id);
    }

    /**
     * @param  list<int>  $userIds
     * @param  Collection<int, ?Submission>  $current  each student's newest version, by user id
     * @return Collection<int, self> by user id
     */
    public static function forMany(Activity $activity, array $userIds, Collection $current): Collection
    {
        $overrides = AssignmentOverride::query()->where('activity_id', $activity->id)->get()->toBase();
        $byGroup = $overrides->whereNotNull('group_id')->keyBy('group_id');
        $byUser = $overrides->whereNotNull('user_id')->keyBy('user_id');

        $groups = $byGroup->isEmpty() ? collect() : DB::table('group_members')
            ->whereIn('group_id', $byGroup->keys())->whereIn('user_id', $userIds)->get()->groupBy('user_id');

        $normal = [
            'opens_at' => $activity->opens_at,
            'due_at' => $activity->due_at,
            'closes_at' => $activity->closes_at,
            'max_attempts' => $activity->assignment->max_attempts,
        ];

        return collect($userIds)->mapWithKeys(function (int $id) use ($normal, $byGroup, $byUser, $groups, $current) {
            $mine = $byGroup->only($groups->get($id, collect())->pluck('group_id'));
            $values = $normal;

            foreach (self::FIELDS as $field) {
                // In two groups with an override the kinder value counts: the earliest start, otherwise the latest or highest.
                $fromGroups = $mine->pluck($field)->filter();
                $values[$field] = $byUser->get($id)?->{$field}
                    ?? ($field === 'opens_at' ? $fromGroups->min() : $fromGroups->max())
                    ?? $normal[$field];
            }

            return [$id => new self(...array_values($values), extended: $current->get($id)?->extended_until)];
        });
    }

    /** What late is measured against. */
    public function deadline(): ?CarbonInterface
    {
        return $this->extended ?? $this->due;
    }

    public function notOpenYet(): bool
    {
        return (bool) $this->opens?->isFuture();
    }

    public function closed(): bool
    {
        return $this->closes !== null && ! $this->closes->isFuture() && ! $this->extended?->isFuture();
    }

    /** Whether another version may be started after this one. */
    public function allowsAfter(int $number): bool
    {
        return $this->maxAttempts === null || $number < $this->maxAttempts;
    }

    /**
     * The "Time remaining" line.
     *
     * @return array{string, string}|null the text and a badge tone
     */
    public function remaining(?Submission $sent): ?array
    {
        $deadline = $this->deadline();

        if ($deadline === null) {
            return null;
        }

        $span = fn (CarbonInterface $from) => $from->diffForHumans($deadline, ['parts' => 2, 'syntax' => CarbonInterface::DIFF_ABSOLUTE, 'join' => ' ']);

        return match (true) {
            $sent?->submitted_at !== null && $sent->submitted_at->gt($deadline) => [__('Submitted :time late', ['time' => $span($sent->submitted_at)]), 'danger'],
            $sent?->submitted_at !== null => [__('Submitted :time early', ['time' => $span($sent->submitted_at)]), 'success'],
            $deadline->isPast() => [__('Overdue by :time', ['time' => $span(now())]), 'danger'],
            default => [__(':time remaining', ['time' => $span(now())]), 'neutral'],
        };
    }
}
