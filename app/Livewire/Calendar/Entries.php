<?php

namespace App\Livewire\Calendar;

use App\Activities\ActivityTypes;
use App\Availability\Availability;
use App\Models\Activity;
use App\Models\CalendarEvent;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use App\Personal\OwnDates;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Date;

/** Everything a person's calendar shows: activity dates from their courses, and events people added. */
final class Entries
{
    /** Kinds that can be switched off, with the badge tone of each. */
    public const TYPES = ['site' => 'danger', 'course' => 'warning', 'group' => 'success', 'user' => 'info'];

    /**
     * Sorted by time. `at` is UTC, `local` and `ends` are in the person's timezone.
     *
     * @param  list<string>  $hidden  types to leave out
     * @return Collection<int, array{key: string, type: string, title: string, label: ?string, icon: string, course: ?Course, at: CarbonInterface, local: CarbonInterface, ends: ?CarbonInterface, url: ?string, done: bool, overdue: bool, event: ?CalendarEvent}>
     */
    public static function between(User $user, CarbonInterface $from, CarbonInterface $to, ?int $courseId = null, array $hidden = []): Collection
    {
        $entries = self::events($user, $from, $to, $hidden);

        if (! in_array('course', $hidden, true)) {
            $entries = $entries
                ->concat(Deadlines::between($user, $from, $to)->map(fn (array $due) => self::activity($due['activity'], 'due', __('Due'), $due['due_at'], $user, $due)))
                ->concat(self::openings($user, $from, $to));
        }

        return $entries
            ->when($courseId, fn (Collection $all) => $all->filter(fn (array $entry) => $entry['course'] === null || $entry['course']->id === $courseId))
            ->sortBy([fn (array $a, array $b) => [$a['at']->timestamp, $a['key']] <=> [$b['at']->timestamp, $b['key']]])
            ->values();
    }

    /** @return Collection<int, array<string, mixed>> */
    private static function events(User $user, CarbonInterface $from, CarbonInterface $to, array $hidden): Collection
    {
        return CalendarEvent::query()
            ->visibleTo($user)
            ->whereNotIn('type', $hidden)
            ->where('starts_at', '<=', $to)
            ->where(fn (Builder $end) => $end->where('starts_at', '>=', $from)->orWhere('ends_at', '>', $from))
            ->with(['course', 'group'])
            ->get()
            ->toBase()
            ->map(fn (CalendarEvent $event) => [
                'key' => "event-{$event->id}",
                'type' => $event->type,
                'title' => $event->title,
                'label' => $event->group?->name,
                'icon' => match ($event->type) {
                    'site' => 'globe-alt', 'course' => 'academic-cap', 'group' => 'user-group', default => 'user',
                },
                'course' => $event->course,
                'at' => $event->starts_at,
                'local' => self::local($event->starts_at, $user),
                'ends' => $event->ends_at ? self::local($event->ends_at, $user) : null,
                'url' => null,
                'done' => false,
                'overdue' => false,
                'event' => $event,
            ]);
    }

    /** When activities open and close. The due date comes from Deadlines, which knows about extensions. */
    private static function openings(User $user, CarbonInterface $from, CarbonInterface $to): Collection
    {
        $own = OwnDates::of($user);

        return Activity::query()
            ->visibleToStudents()
            ->whereIn('course_id', $user->enrolments->filter->isCurrent()->map(fn (Enrolment $enrolment) => $enrolment->course_id))
            ->whereNotIn('id', Availability::hiddenIds($user))
            ->where(fn (Builder $dates) => $dates->whereBetween('opens_at', [$from, $to])->orWhereBetween('closes_at', [$from, $to])->orWhereIn('id', $own->activityIds()))
            ->with(['course', 'section'])
            ->get()
            ->toBase()
            ->map(fn (Activity $activity) => $user->learnsIn($activity->course) ? $own->apply($activity) : $activity)
            ->flatMap(fn (Activity $activity) => collect(['opens' => [__('Opens'), $activity->opens_at], 'closes' => [__('Closes'), $activity->closes_at]])
                ->filter(fn (array $date) => $date[1]?->betweenIncluded($from, $to))
                ->reject(fn (array $date, string $kind) => $kind === 'closes' && $date[1]->equalTo($activity->due_at))
                ->map(fn (array $date, string $kind) => self::activity($activity, $kind, $date[0], $date[1], $user))
                ->values());
    }

    /** @return array<string, mixed> */
    private static function activity(Activity $activity, string $kind, string $label, CarbonInterface $at, User $user, array $due = []): array
    {
        return [
            'key' => "{$kind}-{$activity->id}",
            'type' => 'course',
            'title' => $activity->title,
            'label' => $label,
            'icon' => ActivityTypes::get($activity->type)->icon(),
            'course' => $activity->course,
            'at' => $at,
            'local' => $due['local'] ?? self::local($at, $user),
            'ends' => null,
            'url' => route('activities.show', $activity),
            'done' => $due['done'] ?? false,
            'overdue' => $due['overdue'] ?? false,
            'event' => null,
        ];
    }

    /** A clock time in the person's own timezone, without its zone, so days compare as plain dates. */
    public static function local(CarbonInterface $utc, User $user): CarbonInterface
    {
        return Date::parse(LocalTime::forInput($utc, $user));
    }
}
