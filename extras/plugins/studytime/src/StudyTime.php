<?php

namespace Addons\Studytime;

use Addons\Studytime\Models\Day;
use App\Enums\CourseRole;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use App\Settings\Settings;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** Fills and reads the minutes of each day. Pages never read the log itself, so they stay fast and outlive old page views. */
final class StudyTime
{
    /** On the clock of the server, which keeps UTC. */
    public const string RUNS = '02:30';

    /** People in one go. */
    private const int GROUP = 500;

    /**
     * The last day that is counted, in the time zone of the site. Mostly yesterday, but far from UTC the run may still have to come.
     * A visit can go on after midnight, so a day is over half an hour later.
     */
    public static function until(): CarbonImmutable
    {
        $run = CarbonImmutable::today('UTC')->setTimeFromTimeString(self::RUNS);

        return ($run->isFuture() ? $run->subDay() : $run)->setTimezone(Settings::get('timezone'))
            ->subSeconds(Estimate::PAUSE)->subDay()->startOfDay();
    }

    /** Counts every day after the last one that is stored. Doing it again changes nothing. */
    public static function fill(): void
    {
        $zone = Settings::get('timezone');
        // Before this the page views are gone, and the few other things in the log would give a wrong picture.
        $first = AuditEvent::whereIn('name', ['course.viewed', 'activity.viewed'])->min('created_at');

        if ($first !== null) {
            $day = CarbonImmutable::parse($first, 'UTC')->setTimezone($zone)->startOfDay();
            $last = Day::max('day');
            $day = $last === null ? $day : $day->max(CarbonImmutable::parse($last, $zone)->addDay()->startOfDay());

            for ($until = self::until(); $day <= $until; $day = $day->addDay()->startOfDay()) {
                self::count($day);
            }
        }

        // The log keeps the page views of people who were erased, maybe while this ran or while the plugin was off.
        Day::whereIn('user_id', User::whereNotNull('erased_at')->select('id'))->delete();
    }

    private static function count(CarbonImmutable $day): void
    {
        $end = $day->addDay()->startOfDay();
        // A visit can begin before midnight and go on after it.
        $log = fn () => AuditEvent::query()->toBase()
            ->whereBetween('created_at', [$day->subSeconds(Estimate::PAUSE)->utc(), $end->addSeconds(Estimate::PAUSE)->utc()]);
        $students = fn (): Builder => Enrolment::query()->where('role', CourseRole::Student);
        $people = $log()->whereIn('user_id', $students()->select('user_id'))->distinct()->orderBy('user_id')->pluck('user_id');

        // The whole day or nothing: the next run goes on after the last day it finds.
        DB::transaction(function () use ($day, $end, $log, $students, $people): void {
            foreach ($people->chunk(self::GROUP) as $ids) {
                // People before their days, in the order of an erasure. The other way round the two could wait for each other for ever.
                $ids = User::whereKey($ids)->whereNull('erased_at')->orderBy('id')->lock('for key share')->pluck('id');
                $learns = $students()->whereIn('user_id', $ids)->toBase()->get(['user_id', 'course_id'])
                    ->groupBy('user_id')->map(fn (Collection $rows) => $rows->pluck('course_id', 'course_id'));
                $rows = [];

                foreach ($log()->whereIn('user_id', $ids)->orderBy('user_id')->orderBy('created_at')->orderBy('id')
                    ->get(['user_id', 'course_id', 'created_at'])->groupBy('user_id') as $person => $pages) {
                    // What somebody does in a course they teach or only look at ends the time before it, and counts for no course.
                    $pages = $pages->map(fn (object $page) => [strtotime("{$page->created_at} UTC"), $learns[$person][$page->course_id] ?? null])->all();

                    foreach (Estimate::minutes($pages, $day->getTimestamp(), $end->getTimestamp()) as $course => $minutes) {
                        $rows[] = ['user_id' => $person, 'course_id' => $course, 'day' => $day->toDateString(), 'minutes' => $minutes];
                    }
                }

                foreach (array_chunk($rows, 1000) as $part) {
                    Day::upsert($part, ['user_id', 'course_id', 'day'], ['minutes']);
                }
            }
        });
    }

    /** @return Collection<int, array{date: CarbonImmutable, label: string, minutes: int}> one person in all courses together, for each of the last days, the newest first */
    public static function lately(User $user, int $days): Collection
    {
        $until = self::until();
        $minutes = Day::where('user_id', $user->id)->whereBetween('day', [$until->subDays($days - 1)->toDateString(), $until->toDateString()])
            ->groupBy('day')->toBase()->selectRaw('day, sum(minutes) as minutes')->pluck('minutes', 'day');

        return collect(range(0, $days - 1))->map(fn (int $back) => $until->subDays($back))->map(fn (CarbonImmutable $date) => [
            'date' => $date, 'label' => $date->translatedFormat('D j M'), 'minutes' => (int) ($minutes[$date->toDateString()] ?? 0),
        ]);
    }

    /** @return Collection<int, array{label: string, minutes: int}> everything one person did, by the title of the course */
    public static function byCourse(User $user): Collection
    {
        return self::withCourse($user)->groupBy('courses.id', 'courses.title')->orderBy('courses.title')->orderBy('courses.id')
            ->selectRaw('courses.title, sum(studytime_days.minutes) as minutes')->get()
            ->map(fn (object $row) => ['label' => $row->title, 'minutes' => (int) $row->minutes]);
    }

    /**
     * @param  Collection<int, int>  $people  user ids
     * @return Collection<int, object{user_id: int, total: int, lately: int}> by person; somebody without any time is missing
     */
    public static function inCourse(Course $course, Collection $people): Collection
    {
        return Day::where('course_id', $course->id)->whereIn('user_id', $people)->groupBy('user_id')->toBase()
            ->selectRaw('user_id, sum(minutes) as total, sum(case when day > ? then minutes else 0 end) as lately', [self::until()->subWeeks(4)->toDateString()])
            ->get()->keyBy('user_id');
    }

    /** @return list<object{course: string, day: string, minutes: int}> */
    public static function ownData(User $user): array
    {
        return self::withCourse($user)->orderBy('studytime_days.day')->orderBy('courses.id')
            ->get(['courses.title as course', 'studytime_days.day', 'studytime_days.minutes'])->all();
    }

    public static function words(int $minutes): string
    {
        return $minutes < 60 ? __(':minutes min', ['minutes' => $minutes])
            : __(':hours h :minutes min', ['hours' => intdiv($minutes, 60), 'minutes' => $minutes % 60]);
    }

    private static function withCourse(User $user): \Illuminate\Database\Query\Builder
    {
        return Day::where('user_id', $user->id)->join('courses', 'courses.id', '=', 'studytime_days.course_id')->toBase();
    }
}
