<?php

namespace Addons\Checklist;

use Addons\Checklist\Models\Checklist;
use Addons\Checklist\Models\ChecklistItem;
use Addons\Checklist\Models\ChecklistTick;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** What is on a list, what is ticked and who is done. The only writer of checklist_ticks. Callers authorise first. */
final class Checklists
{
    public static function of(Activity $activity): Checklist
    {
        return Checklist::firstOrNew(['activity_id' => $activity->id]);
    }

    /**
     * In order. linkedActivity is only there when it can tick the item: one that is gone or keeps no completion leaves it to people.
     *
     * @return Collection<int, ChecklistItem>
     */
    public static function items(Activity $activity): Collection
    {
        return ChecklistItem::where('activity_id', $activity->id)->orderBy('position')->orderBy('id')
            ->with(['linkedActivity' => fn ($linked) => $activity->course->tracksCompletion()
                ? $linked->where('completion_rule', '!=', CompletionRule::None) : $linked->whereIn('id', [])])
            ->get();
    }

    /**
     * What is ticked, by person and then item, in as many queries for one person as for a whole class.
     * The tick of a linked item is made up here from the completion of its activity, and never saved.
     *
     * @param  Collection<int, ChecklistItem>  $items  from items()
     * @param  list<int>  $userIds
     * @return array<int, array<int, ChecklistTick>>
     */
    public static function ticks(Collection $items, array $userIds): array
    {
        [$linked, $byHand] = $items->partition(fn (ChecklistItem $item) => $item->linkedActivity !== null);
        $found = [];

        foreach (ChecklistTick::whereIn('checklist_item_id', $byHand->pluck('id'))->whereIn('user_id', $userIds)->with('teacher')->get() as $tick) {
            $found[$tick->user_id][$tick->checklist_item_id] = $tick;
        }

        foreach (ActivityCompletion::whereIn('activity_id', $linked->pluck('linked_activity_id')->unique())->whereIn('user_id', $userIds)->get() as $row) {
            foreach ($linked->where('linked_activity_id', $row->activity_id) as $item) {
                $found[$row->user_id][$item->id] = new ChecklistTick(['by_student' => $row->completed_at, 'by_teacher' => $row->completed_at]);
            }
        }

        return $found;
    }

    /**
     * How far one person is with what must be done, or with what may be done when nothing must.
     *
     * @param  Collection<int, ChecklistItem>  $items
     * @param  array<int, ChecklistTick>  $ticks  of this person, by item
     * @param  string  $column  whose ticks to count: by_student or by_teacher
     * @return array{done: int, all: int}
     */
    public static function progress(Collection $items, array $ticks, string $column): array
    {
        $counted = $items->where('kind', 'must')->whenEmpty(fn () => $items->where('kind', 'may'));

        return [
            'done' => $counted->filter(fn (ChecklistItem $item) => isset($ticks[$item->id]->{$column}))->count(),
            'all' => $counted->count(),
        ];
    }

    /**
     * Who has the tick that counts on everything they must do, in one query for any number of people. Nobody is done with a list without such an item.
     *
     * @return list<int> user ids
     */
    public static function done(Activity $activity, ?User $only = null): array
    {
        $must = self::items($activity)->where('kind', 'must');

        if ($must->isEmpty()) {
            return [];
        }

        [$linked, $byHand] = $must->partition(fn (ChecklistItem $item) => $item->linkedActivity !== null);
        $having = fn (Builder $rows, string $column, Collection $all): Builder => $rows->select('user_id')->whereIn($column, $all)
            ->when($only, fn (Builder $query) => $query->where('user_id', $only->id))
            ->groupBy('user_id')->havingRaw('count(*) = ?', [$all->count()]);

        $ticked = $byHand->isEmpty() ? null
            : $having(ChecklistTick::whereNotNull(self::of($activity)->counts()), 'checklist_item_id', $byHand->pluck('id'));
        $finished = $linked->isEmpty() ? null
            : $having(ActivityCompletion::query(), 'activity_id', $linked->pluck('linked_activity_id')->unique());

        return ($ticked && $finished ? $ticked->whereIn('user_id', $finished) : $ticked ?? $finished)->pluck('user_id')->all();
    }

    /**
     * The first tick stays when two people tick the same, so its date and its teacher do too.
     *
     * @param  ?User  $teacher  the member of staff who ticks, or null when the student does
     * @return bool whether this finished the activity, or undid that
     */
    public static function tick(Activity $activity, int $itemId, User $student, bool $on, ?User $teacher = null): bool
    {
        $column = $teacher ? 'by_teacher' : 'by_student';
        abort_unless(self::of($activity)->takes($column), 403);

        return DB::transaction(function () use ($activity, $itemId, $student, $on, $teacher, $column): bool {
            // Shared: students do not wait for each other, but somebody who removes the item waits for this tick.
            ChecklistItem::where('activity_id', $activity->id)->where('kind', '!=', 'heading')->sharedLock()->findOrFail($itemId);
            abort_if(self::items($activity)->find($itemId)?->linkedActivity !== null, 403);
            self::oneByOne($activity, $student);

            $tick = ChecklistTick::firstOrNew(['checklist_item_id' => $itemId, 'user_id' => $student->id]);

            if (isset($tick->{$column}) !== $on) {
                $tick->fill([$column => $on ? now() : null, ...$teacher ? ['teacher_id' => $on ? $teacher->id : null] : []]);
                $tick->by_student || $tick->by_teacher ? $tick->save() : $tick->delete();
            }

            return self::check($activity, $student);
        });
    }

    /** A linked activity was finished. A link can only go to another activity, so a list never waits for itself. */
    public static function follow(ActivityCompletion $completion): void
    {
        $lists = Activity::where('type', 'checklist')->where('completion_rule', CompletionRule::Submitted)->whereKeyNot($completion->activity_id)
            ->whereIn('id', ChecklistItem::where('linked_activity_id', $completion->activity_id)->select('activity_id'))->with('course')->get();

        foreach ($lists as $list) {
            self::settle($list, $completion->user);
        }
    }

    /** Looks at the whole list of one person again. Returns whether this finished the activity, or undid that. */
    public static function settle(Activity $activity, User $user): bool
    {
        return DB::transaction(function () use ($activity, $user): bool {
            self::oneByOne($activity, $user);

            return self::check($activity, $user);
        });
    }

    /**
     * Brings the completion of one person in line with the list. Call oneByOne() first.
     *
     * @return bool whether it had to change
     */
    private static function check(Activity $activity, User $user): bool
    {
        if ($activity->completion_rule !== CompletionRule::Submitted) {
            return false;
        }

        $done = self::done($activity, $user) !== [];

        if ($done === $activity->completions()->where('user_id', $user->id)->exists()) {
            return false;
        }

        $done ? Completion::record($activity, $user, 'submitted') : Completion::forget($activity, $user);

        return true;
    }

    /** The same for everyone, after the items changed. */
    public static function checkAll(Activity $activity): void
    {
        if ($activity->completion_rule !== CompletionRule::Submitted) {
            return;
        }

        self::oneByOne($activity);
        $done = self::done($activity);
        $had = $activity->completions()->whereNull('set_by')->pluck('user_id')->all();

        User::whereIn('id', [...array_diff($done, $had), ...array_diff($had, $done)])->with('enrolments')->get()
            ->each(fn (User $user) => in_array($user->id, $done, true)
                ? Completion::record($activity, $user, 'submitted') : Completion::forget($activity, $user));
    }

    /**
     * Items that people have ticked and that are not among these rows of the settings form any more.
     *
     * @param  array<int, array<string, mixed>>  $rows
     * @return Collection<int, ChecklistItem> with ticks_count, by id
     */
    public static function removed(Activity $activity, array $rows): Collection
    {
        $kept = array_map(intval(...), array_column(array_filter($rows, fn (array $row) => filled($row['text'] ?? null)), 'id'));

        return ChecklistItem::where('activity_id', $activity->id)->whereNotIn('id', $kept)
            ->whereHas('ticks')->withCount('ticks')->orderBy('position')->get()->keyBy('id');
    }

    /**
     * What an item can be linked to, with what the rows of the settings form are linked to already.
     *
     * @param  array<int, array<string, mixed>>  $rows
     * @return Collection<int, Activity>
     */
    public static function linkable(Course $course, ?Activity $list, array $rows): Collection
    {
        return Activity::where('course_id', $course->id)->when($list, fn (Builder $query) => $query->whereKeyNot($list->id))
            ->where(fn (Builder $either) => $either->where('completion_rule', '!=', CompletionRule::None)
                ->orWhereIn('id', array_map(intval(...), array_column($rows, 'linked_activity_id'))))
            ->orderBy('title')->orderBy('id')->get(['id', 'title', 'completion_rule']);
    }

    /** @return list<array<string, mixed>> what this person has ticked, for the copy of their own data */
    public static function ownData(User $user): array
    {
        return ChecklistTick::where('user_id', $user->id)->with('item.activity')->orderBy('id')->get()
            ->groupBy('item.activity_id')->map(fn (Collection $ticks) => [
                'checklist' => $ticks[0]->item->activity?->title,
                'items' => $ticks->map(fn (ChecklistTick $tick) => [
                    'item' => $tick->item->text,
                    'ticked_by_you' => $tick->by_student,
                    'ticked_by_teacher' => $tick->by_teacher,
                ])->all(),
            ])->values()->all();
    }

    /**
     * Two ticks for one person at the same moment would each miss the other, and nobody would see that the list is done.
     * Without a person: for everyone, when the items themselves change.
     */
    private static function oneByOne(Activity $activity, ?User $student = null): void
    {
        Enrolment::where('course_id', $activity->course_id)->when($student, fn (Builder $query) => $query->where('user_id', $student->id))
            ->orderBy('user_id')->lockForUpdate()->get('id');
    }
}
