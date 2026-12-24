<?php

namespace Addons\Levels;

use Addons\Levels\Models\CourseRules;
use Addons\Levels\Models\Shown;
use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use App\Settings\Settings;
use Carbon\CarbonInterface;
use DateTimeZone;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;

/**
 * Points are never stored. They are worked out from what the core keeps, so taking back a completion, deleting a post or
 * resetting the course takes its points along. Only courses with a row in levels_courses give points.
 */
final class Points
{
    /** What a finished activity gives. */
    private const string WORTH = 'coalesce(levels_activities.points, levels_courses.points_activity)';

    /**
     * The students of a course with their points, 0 included. Nobody else is in it.
     *
     * @param  ?list<int>  $userIds  null for all of them
     * @return Collection<int, int> by user id
     */
    public static function for(Course $course, ?array $userIds = null): Collection
    {
        return self::count([$course->id], $userIds)->get($course->id, collect());
    }

    /**
     * One student in several courses.
     *
     * @param  list<int>  $courseIds
     * @return Collection<int, int> by course id
     */
    public static function of(User $user, array $courseIds): Collection
    {
        return self::count($courseIds, [$user->id])->map(fn (Collection $points) => $points->first());
    }

    /**
     * What gave a student points lately, newest first.
     *
     * @return Collection<int, array{title: string, url: ?string, at: CarbonInterface, points: int}>
     */
    public static function recent(Course $course, User $user, CourseRules $rules, int $limit = 10): Collection
    {
        $done = self::done([$course->id], [$user->id])->whereRaw(self::WORTH.' > 0')->orderByDesc('activity_completions.completed_at')->limit($limit)
            ->selectRaw('activities.id, activities.title, activity_completions.completed_at, '.self::WORTH.' as points')->get();
        // The teacher may have hidden an activity, or locked it with a new rule, since.
        $open = $done->isEmpty() ? collect() : Activity::query()->visibleTo($user)->whereKey($done->pluck('id'))->pluck('id');

        $posts = $rules->points_post === 0 ? collect() : self::days([$course->id], [$user->id])->orderByDesc('last_at')->limit($limit)->get();
        $finished = $course->enrolments()->where('user_id', $user->id)->where('role', CourseRole::Student)->value('completed_at');

        return $done->map(fn (object $row) => $open->contains($row->id)
            ? ['title' => $row->title, 'url' => route('activities.show', $row->id), 'at' => Date::parse($row->completed_at), 'points' => (int) $row->points]
            : ['title' => __('An activity that is not shown now'), 'url' => null, 'at' => Date::parse($row->completed_at), 'points' => (int) $row->points])
            ->concat($posts->map(fn (object $day) => [
                'title' => $day->posts > $rules->posts_per_day
                    ? __('Forum posts: :counted of :all counted', ['counted' => $rules->posts_per_day, 'all' => $day->posts])
                    : trans_choice('{1}1 forum post|[2,*]:count forum posts', $day->posts),
                'url' => null,
                'at' => Date::parse($day->last_at),
                'points' => min($day->posts, $rules->posts_per_day) * $rules->points_post,
            ]))
            ->when($finished !== null && $rules->points_course > 0, fn (Collection $all) => $all->push([
                'title' => __('You finished the course'), 'url' => null, 'at' => $finished, 'points' => $rules->points_course,
            ]))
            ->sortByDesc('at')->take($limit)->values();
    }

    /**
     * What a student can still finish now, the ones that give the most first. Each has level_points.
     *
     * @return Collection<int, Activity>
     */
    public static function toDo(Course $course, User $user, CourseRules $rules, int $limit = 5): Collection
    {
        $worth = 'coalesce(levels_activities.points, ?)';

        return ! $course->tracksCompletion() ? collect() : Activity::query()->openTo($user)
            ->where('activities.course_id', $course->id)
            ->where('activities.completion_rule', '!=', CompletionRule::None)
            ->whereDoesntHave('completions', fn ($done) => $done->where('user_id', $user->id))
            ->leftJoin('levels_activities', 'levels_activities.activity_id', '=', 'activities.id')
            ->whereRaw("{$worth} > 0", [$rules->points_activity])
            ->select('activities.*')->selectRaw("{$worth} as level_points", [$rules->points_activity])
            ->orderByDesc('level_points')->orderBy('activities.id')
            ->limit($limit)->get();
    }

    /** @return list<array{course: ?string, points: ?int, level: ?int, in_ranking: bool}> for "Your data" */
    public static function ownData(User $user): array
    {
        $shown = Shown::where('user_id', $user->id)->pluck('course_id');
        $rules = CourseRules::where('is_on', true)->whereIn('course_id', $user->enrolments()->select('course_id'))->get()->keyBy('course_id');
        $points = self::of($user, $rules->keys()->all());
        $titles = Course::whereKey($points->keys()->concat($shown))->orderBy('title')->pluck('title', 'id');

        return $titles->map(fn (string $title, int $id) => [
            'course' => $title,
            'points' => $points->get($id),
            'level' => $points->has($id) ? $rules[$id]->standing($points[$id])['level'] : null,
            'in_ranking' => $shown->contains($id),
        ])->values()->all();
    }

    /**
     * Three queries, however many courses and people.
     *
     * @param  list<int>  $courseIds
     * @param  ?list<int>  $userIds
     * @return Collection<int, Collection<int, int>> by course id, then user id
     */
    private static function count(array $courseIds, ?array $userIds): Collection
    {
        $done = self::done($courseIds, $userIds)->groupBy('activities.course_id', 'activity_completions.user_id')
            ->selectRaw('activities.course_id, activity_completions.user_id, sum('.self::WORTH.') as points');
        $posts = DB::query()->fromSub(self::days($courseIds, $userIds), 'days')->groupBy('course_id', 'user_id')
            ->selectRaw('course_id, user_id, sum(points_post * case when posts > posts_per_day then posts_per_day else posts end) as points');
        $sums = [];

        foreach ([...$done->get(), ...$posts->get()] as $row) {
            $sums[$row->course_id][$row->user_id] = ($sums[$row->course_id][$row->user_id] ?? 0) + (int) $row->points;
        }

        return Enrolment::query()->active()->where('enrolments.role', CourseRole::Student)
            ->join('levels_courses', 'levels_courses.course_id', '=', 'enrolments.course_id')
            ->whereIn('enrolments.course_id', $courseIds)
            ->when($userIds !== null, fn ($query) => $query->whereIn('enrolments.user_id', $userIds))
            ->orderBy('enrolments.id')->toBase()->get(['enrolments.course_id', 'enrolments.user_id', 'enrolments.completed_at', 'levels_courses.points_course'])
            ->groupBy('course_id')->map(fn (Collection $students) => $students->mapWithKeys(fn (object $student) => [
                $student->user_id => ($sums[$student->course_id][$student->user_id] ?? 0) + ($student->completed_at === null ? 0 : (int) $student->points_course),
            ]));
    }

    /**
     * Finished activities that were not deleted.
     *
     * @param  list<int>  $courseIds
     * @param  ?list<int>  $userIds
     */
    private static function done(array $courseIds, ?array $userIds): Builder
    {
        return DB::table('activity_completions')
            ->join('activities', 'activities.id', '=', 'activity_completions.activity_id')
            ->join('levels_courses', 'levels_courses.course_id', '=', 'activities.course_id')
            ->leftJoin('levels_activities', 'levels_activities.activity_id', '=', 'activities.id')
            ->whereNull('activities.deleted_at')
            ->whereIn('activities.course_id', $courseIds)
            ->when($userIds !== null, fn (Builder $query) => $query->whereIn('activity_completions.user_id', $userIds));
    }

    /**
     * How many posts each person wrote on each day, without private replies.
     *
     * @param  list<int>  $courseIds
     * @param  ?list<int>  $userIds
     */
    private static function days(array $courseIds, ?array $userIds): Builder
    {
        return DB::table('posts')
            ->join('discussions', 'discussions.id', '=', 'posts.discussion_id')
            ->join('activities', 'activities.id', '=', 'discussions.activity_id')
            ->join('levels_courses', 'levels_courses.course_id', '=', 'activities.course_id')
            ->whereNull(['posts.deleted_at', 'posts.private_to_user_id', 'discussions.deleted_at', 'activities.deleted_at'])
            ->whereIn('activities.course_id', $courseIds)
            ->when($userIds !== null, fn (Builder $query) => $query->whereIn('posts.user_id', $userIds))
            ->groupBy('activities.course_id', 'posts.user_id', 'levels_courses.points_post', 'levels_courses.posts_per_day')->groupByRaw(self::day())
            ->selectRaw('activities.course_id, posts.user_id, levels_courses.points_post, levels_courses.posts_per_day, count(*) as posts, max(posts.created_at) as last_at');
    }

    /**
     * SQL for the day of a post on the clock of the site, with the summer or winter time of that moment. Every change of
     * the clock comes from PHP, because SQLite knows no time zones and PostgreSQL can have an older list of them.
     */
    private static function day(): string
    {
        $isPostgres = DB::getDriverName() === 'pgsql';
        $shift = fn (array $change): string => ($isPostgres ? 'interval ' : '')."'{$change['offset']} seconds'";
        // The first one is how the clock stood in 2020. Nobody wrote in Noodle before that.
        $changes = (new DateTimeZone(Settings::get('timezone')))->getTransitions(strtotime('2020-01-01 UTC'), now()->getTimestamp());
        $when = collect($changes)->reverse()->map(fn (array $change) => "when posts.created_at >= '".gmdate('Y-m-d H:i:s', $change['ts'])."' then ".$shift($change))->implode(' ');

        return 'date(posts.created_at'.($isPostgres ? ' + ' : ', ')."case {$when} else {$shift($changes[0])} end)";
    }
}
