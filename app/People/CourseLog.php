<?php

namespace App\People;

use App\Audit\Events;
use App\Models\Activity;
use App\Models\Assignment;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\DataRequest;
use App\Models\Discussion;
use App\Models\Enrolment;
use App\Models\GlossaryEntry;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\LessonAttempt;
use App\Models\Post;
use App\Models\QuizAttempt;
use App\Models\Record;
use App\Models\Submission;
use App\Models\User;
use App\Models\WikiPage;
use App\Models\WorkshopSubmission;
use App\Support\LocalTime;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;

/** The audit log of one course, in words. */
final class CourseLog
{
    public const ACTIONS = ['view' => 'View', 'create' => 'Create', 'update' => 'Update', 'delete' => 'Delete'];

    /** The last word of an event name says what happened. Everything not listed here is an update. */
    private const WORDS = [
        'view' => ['viewed', 'downloaded'],
        'create' => ['created', 'added', 'started', 'submitted', 'imported', 'restored'],
        'delete' => ['deleted', 'removed', 'ended'],
    ];

    /** What the event means for learning. */
    public const LEVELS = ['teaching' => 'Teaching', 'participating' => 'Participating', 'other' => 'Other'];

    /** Without a signed-in person an event comes from a scheduled task or a job in the background. */
    public const ORIGINS = ['web' => 'Web', 'cli' => 'System'];

    private const PARTICIPATING = [
        'course.viewed', 'activity.viewed', 'submission.submitted', 'attempt.started', 'attempt.submitted', 'attempt.abandoned',
        'wiki.page_created', 'wiki.page_updated',
    ];

    /** First words of events about running the course. Whatever is in neither list is teaching. */
    private const OTHER = ['enrolment', 'enrolment_method', 'group', 'role', 'backup', 'cohort'];

    /** Adding a whole year to a group is one event. */
    private const MAX_NAMES = 10;

    /** What sits inside one activity, each with an activity_id. */
    private const INSIDE = [
        Submission::class, QuizAttempt::class, Discussion::class, GradeItem::class, WikiPage::class,
        WorkshopSubmission::class, Record::class, GlossaryEntry::class, LessonAttempt::class,
    ];

    /** @return Builder<AuditEvent> */
    public static function of(Course $course): Builder
    {
        return AuditEvent::query()->where('course_id', $course->id);
    }

    public static function whereAction(Builder $query, string $action): void
    {
        $words = self::WORDS[$action] ?? array_merge(...array_values(self::WORDS));

        $query->{isset(self::WORDS[$action]) ? 'where' : 'whereNot'}(function (Builder $any) use ($words): void {
            foreach ($words as $word) {
                $any->orWhere('name', 'like', '%'.$word);
            }
        });
    }

    public static function whereLevel(Builder $query, string $level): void
    {
        $other = function (Builder $any): void {
            foreach (self::OTHER as $word) {
                $any->orWhere('name', 'like', $word.'.%');
            }
        };

        match ($level) {
            'participating' => $query->whereIn('name', self::PARTICIPATING),
            'other' => $query->where($other),
            default => $query->whereNotIn('name', self::PARTICIPATING)->whereNot($other),
        };
    }

    /** The activity itself, and the work, marks and posts inside it. */
    public static function whereActivity(Builder $query, int $id): void
    {
        $query->where(fn (Builder $either) => $either
            ->where(fn (Builder $itself) => $itself->where('subject_type', (new Activity)->getMorphClass())->where('subject_id', $id))
            ->orWhere(fn (Builder $inside) => self::whereInside($inside, [$id])));
    }

    /**
     * Assignments that hide the names of their work for now. A list about one person or group has to leave their work
     * and marks out, because being in that list tells whose they are.
     *
     * @return list<int> activity ids
     */
    public static function nameless(Course $course): array
    {
        return Assignment::whereIn('activity_id', Activity::withTrashed()->where('course_id', $course->id)->select('id'))
            ->get()->filter->hidesNames()->pluck('activity_id')->all();
    }

    /** @param  list<int>  $activityIds */
    public static function whereNotInside(Builder $query, array $activityIds): void
    {
        // An event about nothing in particular has no subject type, and SQL would drop it with a plain "not".
        $query->where(fn (Builder $either) => $either->whereNull('subject_type')
            ->orWhereNot(fn (Builder $inside) => self::whereInside($inside, $activityIds)));
    }

    /** @param  list<int>  $activityIds */
    private static function whereInside(Builder $query, array $activityIds): void
    {
        $ids = [
            Post::class => Post::withTrashed()->whereIn('discussion_id', Discussion::withoutGlobalScopes()->whereIn('activity_id', $activityIds)->select('id'))->select('id'),
            Grade::class => Grade::whereIn('grade_item_id', GradeItem::withoutGlobalScopes()->whereIn('activity_id', $activityIds)->select('id'))->select('id'),
        ];

        foreach (self::INSIDE as $class) {
            $ids[$class] = $class::withoutGlobalScopes()->whereIn('activity_id', $activityIds)->select('id');
        }

        $query->where(function (Builder $any) use ($ids): void {
            foreach ($ids as $class => $those) {
                $any->orWhere(fn (Builder $one) => $one->where('subject_type', (new $class)->getMorphClass())->whereIn('subject_id', $those));
            }
        });
    }

    /**
     * @param  Collection<int, AuditEvent>  $events
     * @return list<array{id: int, time: string, who: string, affected: string, context: string, component: string, event: string, description: string, origin: string, ip: string}>
     */
    public static function rows(Course $course, Collection $events): array
    {
        $about = self::about($events);

        return $events->map(function (AuditEvent $event) use ($course, $about): array {
            ['activity' => $activity, 'hidden' => $hidden, 'affected' => $affected] = $about[$event->id];

            return [
                'id' => $event->id,
                'time' => (string) LocalTime::display($event->created_at),
                'who' => $hidden ? __('Name hidden') : ($event->user->name ?? __('System')),
                'affected' => $affected ?? '-',
                'context' => $activity->title ?? $course->title,
                'component' => Str::headline(Str::before($event->name, '.')),
                'event' => Events::name($event->name),
                'description' => $hidden ? '' : implode('; ', Events::details($event)),
                'origin' => __(self::ORIGINS[$event->user_id === null ? 'cli' : 'web']),
                'ip' => $hidden ? '' : (string) $event->ip_address,
            ];
        })->all();
    }

    /**
     * The activity and the people each event is about. Also for the log of the whole site.
     *
     * @param  Collection<int, AuditEvent>  $events
     * @return array<int, array{activity: ?Activity, hidden: bool, affected: ?string}> by event id
     */
    public static function about(Collection $events): array
    {
        // Deleting an assignment does not show the names either.
        $kept = fn ($activity) => $activity->withTrashed()->with('assignment');

        $events->load(['user:id,name', 'subject'])->loadMorph('subject', [
            Enrolment::class => ['user:id,name'],
            Submission::class => ['user:id,name', 'activity' => $kept],
            QuizAttempt::class => ['user:id,name', 'activity'],
            Grade::class => ['user:id,name', 'gradeItem' => fn ($item) => $item->withTrashed()->with(['activity' => $kept])],
            Post::class => ['user:id,name', 'discussion.activity'],
            DataRequest::class => ['user:id,name'],
            ...array_fill_keys([Discussion::class, GradeItem::class, WikiPage::class, WorkshopSubmission::class, Record::class, GlossaryEntry::class, LessonAttempt::class], ['activity']),
        ]);

        $ids = fn (AuditEvent $event): array => array_filter(Arr::flatten(Arr::only($event->data ?? [], Events::PEOPLE)), is_numeric(...));
        $names = User::whereKey($events->flatMap($ids)->unique())->pluck('name', 'id');

        return $events->mapWithKeys(function (AuditEvent $event) use ($ids, $names): array {
            $subject = $event->subject;
            $activity = self::activity($subject);
            // While names are hidden for marking, the log may not tell whose work it is either.
            $hidden = ! $subject instanceof Activity && $activity?->type === 'assignment' && (bool) $activity->assignment?->hidesNames();
            $person = $subject instanceof User ? $subject : ($subject && $subject->relationLoaded('user') ? $subject->getRelation('user') : null);
            $people = $person ? collect([$person->name]) : $names->only($ids($event));
            $more = $people->count() - self::MAX_NAMES;

            return [$event->id => [
                'activity' => $activity,
                'hidden' => $hidden,
                'affected' => $hidden ? __('Name hidden') : ($people->take(self::MAX_NAMES)->implode(', ').($more > 0 ? ' '.__('and :count more', ['count' => $more]) : '') ?: null),
            ]];
        })->all();
    }

    private static function activity(?Model $subject): ?Activity
    {
        return match (true) {
            $subject instanceof Activity => $subject,
            $subject !== null && in_array($subject::class, self::INSIDE, true) => $subject->activity,
            $subject instanceof Grade => $subject->gradeItem?->activity,
            $subject instanceof Post => $subject->discussion?->activity,
            default => null,
        };
    }
}
