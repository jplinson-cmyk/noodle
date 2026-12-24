<?php

namespace Addons\Attendance;

use Addons\Attendance\Models\Mark;
use Addons\Attendance\Models\Session;
use Addons\Attendance\Models\Sheet;
use App\Audit\Audit;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Grade;
use App\Models\User;
use App\Support\LocalTime;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** The only writer of sessions and marks, and what follows from them. Callers authorise first. */
final class Attendance
{
    /** Sessions that can be added at once. */
    public const int MOST = 200;

    /** Codes a student can try in ten minutes. */
    public const int TRIES = 10;

    /**
     * The sessions this person may know about: a student those for them, an assistant with separate groups those of their groups.
     *
     * @return Builder<Session>
     */
    public static function sessions(Activity $activity, User $viewer): Builder
    {
        $staff = $viewer->canMark($activity->course);
        $groups = $staff ? Groups::visibleTo($viewer, $activity) : Groups::of($viewer, $activity->course);

        return Session::where('activity_id', $activity->id)->when($groups !== null, fn (Builder $query) => $query->where(fn (Builder $either) => $either
            ->whereNull('group_id')
            ->orWhereIn('group_id', $groups->modelKeys())
            // A mark still counts for a student who has changed groups, so they can still see it.
            ->when(! $staff, fn (Builder $own) => $own->orWhereHas('marks', fn (Builder $mark) => $mark->where('user_id', $viewer->id)))));
    }

    /**
     * The students in the register of a session, as far as this member of staff may see them, or only those of one group.
     *
     * @return Builder<User>
     */
    public static function students(Session $session, User $viewer, ?int $groupId = null): Builder
    {
        $students = Groups::limit(GradeBook::students($session->activity->course), $viewer, $session->activity, $groupId, 'users.id');

        return $session->group_id === null ? $students : $students->where(fn (Builder $either) => $either
            ->whereIn('users.id', DB::table('group_members')->where('group_id', $session->group_id)->select('user_id'))
            ->orWhereIn('users.id', Mark::where('attendance_session_id', $session->id)->select('user_id')));
    }

    /**
     * Adds one session, or with $until one on each of these weekdays up to that date. Every one starts at the same time on
     * the teacher's clock, also after the clock changes. Returns how many were added: those that are there are not added again.
     *
     * @param  array{starts_at: string, minutes: int, group_id: ?int, note: ?string}  $values  starts_at as the teacher typed it
     * @param  list<int>  $days  1 for Monday to 7 for Sunday
     */
    public static function add(Activity $activity, User $by, array $values, array $days = [], ?string $until = null): int
    {
        [$first, $time] = explode('T', $values['starts_at']);
        $dates = $until === null ? [$first] : [];

        for ($day = Date::parse($first); $until !== null && $day->toDateString() <= $until; $day = $day->addDay()) {
            if (in_array($day->dayOfWeekIso, $days, true)) {
                $dates[] = $day->toDateString();
            }

            if (count($dates) > self::MOST) {
                throw ValidationException::withMessages(['until' => __('That would be more than :count sessions. Choose an earlier last day.', ['count' => self::MOST])]);
            }
        }

        if ($dates === []) {
            throw ValidationException::withMessages(['until' => __('None of the chosen days is between the first and the last day.')]);
        }

        return DB::transaction(function () use ($activity, $by, $values, $dates, $time) {
            // A second click, or a colleague with the same plan, waits here and then finds the sessions.
            Activity::whereKey($activity->id)->lockForUpdate()->get('id');

            $there = Session::where('activity_id', $activity->id)->where('group_id', $values['group_id'])->get('starts_at')
                ->map(fn (Session $session) => $session->starts_at->getTimestamp())->all();
            $new = collect($dates)->map(fn (string $date) => LocalTime::toUtc("{$date}T{$time}", $by))
                ->reject(fn ($start) => in_array($start->getTimestamp(), $there, true));

            if ($new->isNotEmpty()) {
                Session::insert($new->map(fn ($start) => [
                    ...$values, 'activity_id' => $activity->id, 'starts_at' => $start, 'created_at' => now(), 'updated_at' => now(),
                ])->values()->all());
                Audit::log('attendance.sessions_added', $activity, $activity->course, ['sessions' => $new->count(), 'first' => $new->first()->toDateTimeString()]);
            }

            return $new->count();
        });
    }

    /** @param  array{starts_at: string, minutes: int, group_id: ?int, note: ?string}  $values */
    public static function change(Session $session, User $by, array $values): void
    {
        $values['starts_at'] = LocalTime::toUtc($values['starts_at'], $by);

        DB::transaction(function () use ($session, $values) {
            Activity::whereKey($session->activity_id)->lockForUpdate()->get('id');

            if (Session::where('activity_id', $session->activity_id)->where('group_id', $values['group_id'])
                ->where('starts_at', $values['starts_at'])->whereKeyNot($session->id)->exists()) {
                throw ValidationException::withMessages(['starts_at' => __('There is already a session for these people at this time.')]);
            }

            $session->update($values);
            Audit::log('attendance.session_changed', $session->activity, $session->activity->course, ['session' => $session->starts_at->toDateTimeString()]);
        });
    }

    /** False when more people were marked than the teacher was told, so nobody deletes marks without knowing. */
    public static function delete(Session $session, int $known): bool
    {
        return DB::transaction(function () use ($session, $known) {
            $activity = $session->activity;
            $session = Session::lockForUpdate()->findOrFail($session->id);
            $people = $session->marks()->pluck('user_id')->all();

            if (count($people) > $known) {
                return false;
            }

            $session->marks()->delete();
            $session->delete();
            self::grade($activity, $people);
            Audit::log('attendance.session_deleted', $activity, $activity->course, ['session' => $session->starts_at->toDateTimeString(), 'marks' => count($people)]);

            return true;
        });
    }

    /**
     * Marks these students. The last click wins, but with $rest whoever has a mark keeps it. Returns how many were marked.
     *
     * @param  Builder<User>  $students
     */
    public static function mark(Session $session, Builder $students, Status $status, User $by, bool $rest = false): int
    {
        return DB::transaction(function () use ($session, $students, $status, $by, $rest) {
            $activity = $session->activity;
            $session = Session::lockForUpdate()->findOrFail($session->id);
            $ids = $students->when($rest, fn (Builder $query) => $query->whereNotIn('users.id', $session->marks()->select('user_id')))
                ->reorder('users.id')->pluck('users.id')->all();

            if ($ids === []) {
                return 0;
            }

            Mark::upsert(array_map(fn (int $id) => [
                'attendance_session_id' => $session->id, 'user_id' => $id, 'status' => $status->value, 'by_code' => false, 'marked_by' => $by->id,
            ], $ids), ['attendance_session_id', 'user_id'], ['status', 'by_code', 'marked_by']);

            self::take($session, $by);
            self::grade($activity, $ids);
            Audit::log('attendance.marked', $activity, $activity->course, ['session' => $session->starts_at->toDateTimeString(), 'mark' => $status->value, 'people' => $ids]);

            return count($ids);
        });
    }

    /** Lets students mark themselves for some minutes. A code that still works stays, because students may be typing it now. */
    public static function openCode(Session $session, int $minutes, User $by): void
    {
        DB::transaction(function () use ($session, $minutes, $by) {
            $session = Session::lockForUpdate()->findOrFail($session->id);

            if ($session->takesCode()) {
                return;
            }

            // Without letters and digits that look alike.
            $code = implode('', array_map(fn () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[random_int(0, 31)], range(1, 6)));
            $session->update(['code' => $code, 'code_until' => now()->addMinutes($minutes)]);
            self::take($session, $by);
        });
    }

    /**
     * A student types the code. It never changes a mark that is there. Returns the mark the student has now.
     *
     * @throws ValidationException
     */
    public static function checkIn(Activity $activity, User $student, string $code): Mark
    {
        // Counted before the code is looked at, so many tries at the same moment count too.
        if (RateLimiter::hit("attendance-code:{$student->id}", 600) > self::TRIES) {
            throw ValidationException::withMessages(['code' => __('Too many tries. Wait ten minutes, or ask your teacher to mark you.')]);
        }

        $code = Str::upper(preg_replace('/\s+/', '', $code));

        return DB::transaction(function () use ($activity, $student, $code) {
            $session = self::sessions($activity, $student)->whereNotNull('code')->where('code_until', '>', now())->orderBy('id')->lockForUpdate()->get()
                ->first(fn (Session $session) => hash_equals($session->code, $code))
                ?? throw ValidationException::withMessages(['code' => __('This code is wrong, or it does not work any more.')]);

            $mark = $session->marks()->firstOrCreate(['user_id' => $student->id], ['status' => Status::Present, 'by_code' => true]);

            if ($mark->wasRecentlyCreated) {
                self::grade($activity, [$student->id]);
            }

            return $mark;
        });
    }

    /**
     * How often each student has each mark, in the sessions whose register was taken.
     *
     * @param  list<int>|null  $students  ids, or null for all
     * @return array<int, array<string, int>> by student id, then mark. No entry: no mark yet
     */
    public static function counts(Activity $activity, ?array $students = null): array
    {
        $counts = [];

        $rows = Mark::query()->join('attendance_sessions', 'attendance_sessions.id', '=', 'attendance_marks.attendance_session_id')
            ->where('attendance_sessions.activity_id', $activity->id)->whereNotNull('attendance_sessions.taken_at')
            ->when($students !== null, fn (Builder $query) => $query->whereIn('attendance_marks.user_id', $students))
            ->groupBy('attendance_marks.user_id', 'attendance_marks.status')
            ->selectRaw('attendance_marks.user_id, attendance_marks.status, count(*) as times')->toBase()->get();

        foreach ($rows as $row) {
            $counts[$row->user_id][$row->status] = (int) $row->times;
        }

        return $counts;
    }

    /**
     * Works out the grades again, for these students or for all. Call it inside the transaction of the change. Only grades that differ are written.
     *
     * @param  list<int>|null  $students  ids
     */
    public static function grade(Activity $activity, ?array $students = null): void
    {
        if (! $item = $activity->gradeItem()->first()) {
            return;
        }

        // Two marks for one student at the same moment would each miss the other, so the points and marks are read after this.
        GradeBook::hold([$item->id]);
        $item->refresh();
        $sheet = Sheet::of($activity);

        // A teacher can turn the column into words or text in the gradebook, and those cannot hold a percentage.
        if (! $sheet->graded || $item->type !== 'value') {
            return;
        }

        $percents = array_map($sheet->percent(...), self::counts($activity, $students));
        $old = Grade::where('grade_item_id', $item->id)->when($students !== null, fn (Builder $query) => $query->whereIn('user_id', $students))
            ->pluck('activity_points', 'user_id')->map(fn (?string $points) => $points === null ? null : (float) $points);

        $new = collect($students ?? [...array_keys($percents), ...$old->keys()])->unique()
            ->mapWithKeys(fn (int $id) => [$id => isset($percents[$id])
                ? max((float) $item->min_points, round($percents[$id] / 100 * (float) $item->max_points, 2)) : null])
            ->filter(fn (?float $points, int $id) => $points !== $old->get($id));

        // shortcut: one by one, the only way the gradebook writes: about 2 seconds for 300 new grades. Use the queue when classes are much bigger.
        foreach (User::whereIn('id', $new->keys())->orderBy('id')->get() as $student) {
            GradeBook::record($item, $student, $new[$student->id]);
        }
    }

    /** People's work, for "Reset course". */
    public static function clear(Activity $activity): void
    {
        $sessions = Session::where('activity_id', $activity->id);
        Mark::whereIn('attendance_session_id', (clone $sessions)->select('id'))->delete();
        $sessions->delete();
    }

    /** @return list<array<string, mixed>> */
    public static function ownData(User $person): array
    {
        // Also what is in the bin: it is still kept.
        $kept = fn ($query) => $query->withTrashed();

        return Mark::where('user_id', $person->id)->with(['session.activity' => $kept, 'session.activity.course' => $kept])->orderBy('id')->get()->map(fn (Mark $mark) => [
            'course' => $mark->session->activity->course->title,
            'activity' => $mark->session->activity->title,
            'date' => $mark->session->starts_at,
            'mark' => $mark->status->value,
            'note' => $mark->note,
        ])->all();
    }

    /** The marks stay for the statistics of the course, as grades do. */
    public static function erase(User $person): void
    {
        Mark::where('user_id', $person->id)->update(['note' => null]);
    }

    private static function take(Session $session, User $by): void
    {
        if ($session->taken_at === null) {
            $session->update(['taken_at' => now(), 'taken_by' => $by->id]);
        }
    }
}
