<?php

namespace Addons\Groupchoice;

use Addons\Groupchoice\Models\Choice;
use Addons\Groupchoice\Models\Option;
use App\Availability\Facts;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Group;
use App\Models\User;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Who is in which of the groups offered in an activity. Callers authorise first.
 *
 * Nothing about people is kept here: they are members of groups of the course, and App\Groups\Groups writes that.
 */
final class Choices
{
    /** The row can be missing: the activity may have come back after the plugin's data was removed. */
    public static function settings(Activity $activity): Choice
    {
        return Choice::firstOrNew(['activity_id' => $activity->id]);
    }

    /**
     * The groups on offer, by name. Each group has "taken": how many of its members are students of the course now.
     *
     * @return Collection<int, Option>
     */
    public static function options(Activity $activity): Collection
    {
        return Option::where('activity_id', $activity->id)
            ->with(['group' => fn ($group) => $group->withCount(['members as taken' => self::students($activity->course)])])
            ->get()->sortBy('group.name', SORT_NATURAL)->values();
    }

    /**
     * The ones this person is in. More than one only when somebody was put in a second group elsewhere.
     *
     * @param  Collection<int, Option>  $options
     * @return Collection<int, Option>
     */
    public static function of(User $user, Collection $options): Collection
    {
        return $options->whereIn('group_id', DB::table('group_members')->where('user_id', $user->id)
            ->whereIn('group_id', $options->pluck('group_id'))->pluck('group_id'))->values();
    }

    /**
     * Names of members for the page of the activity: only of groups whose members everyone may know, and with separate
     * groups only of this person's own.
     *
     * @param  Collection<int, Option>  $options
     * @return array<int, list<string>> by group id
     */
    public static function names(Activity $activity, User $viewer, Collection $options): array
    {
        $visible = Groups::visibleTo($viewer, $activity);
        $groups = Group::whereKey($options->pluck('group_id'))->where('visibility', 'all')
            ->when($visible !== null, fn (Builder $own) => $own->whereKey($visible->modelKeys()));

        return $groups->with(['members' => fn ($members) => self::students($activity->course)($members)->orderBy('users.name')])->get()
            ->mapWithKeys(fn (Group $group) => [$group->id => $group->members->pluck('name')->all()])->all();
    }

    /** @throws ValidationException when it is not possible; nothing changes then */
    public static function choose(Activity $activity, User $student, int $optionId): void
    {
        DB::transaction(function () use ($activity, $student, $optionId) {
            $options = self::locked($activity, [$student->id]);
            $mine = self::of($student, $options);
            $to = $options->find($optionId);

            $problem = match (true) {
                $to === null => __('This group is not offered any more. Choose another one.'),
                $mine->modelKeys() === [$to->id] => null, // a second press on the same button
                $mine->isNotEmpty() && ! self::settings($activity)->may_change => __('You are in a group already, and this cannot be changed.'),
                $to->isFull() && ! $mine->contains($to) => __(':group is full now. Choose another group.', ['group' => $to->group->name]),
                default => null,
            };

            if ($problem) {
                throw ValidationException::withMessages(['group' => $problem]);
            }

            self::place($options, [$student->id], $to);
            self::settle($activity, new Collection([$student]), true);
        });
    }

    /**
     * Puts these people in one of the groups, full or not, or in none of them.
     *
     * @param  Collection<int, User>  $people
     */
    public static function move(Activity $activity, Collection $people, ?int $optionId): void
    {
        DB::transaction(function () use ($activity, $people, $optionId) {
            $options = self::locked($activity, $people->modelKeys());

            self::place($options, $people->modelKeys(), $optionId === null ? null : $options->findOrFail($optionId));
            self::settle($activity, $people->sortBy('id'), $optionId !== null);
        });
    }

    /**
     * Two people who want the last place wait for each other here. Other activities can offer the same groups, so those
     * rows are locked too. Deleting a group takes its members first and then its options, so that is the order here as well.
     *
     * @param  list<int>  $people  whose groups may change
     * @return Collection<int, Option>
     */
    public static function locked(Activity $activity, array $people = []): Collection
    {
        $offered = Option::where('activity_id', $activity->id)->select('group_id');

        DB::table('group_members')->whereIn('user_id', $people)->whereIn('group_id', $offered)
            ->orderBy('group_id')->orderBy('user_id')->lockForUpdate()->get();
        Option::whereIn('group_id', $offered)->orderBy('id')->lockForUpdate()->get();

        return self::options($activity);
    }

    /**
     * Groups that are not offered here stay as they are.
     *
     * @param  Collection<int, Option>  $options
     * @param  list<int>  $people
     */
    private static function place(Collection $options, array $people, ?Option $to): void
    {
        $others = $options->where('id', '!==', $to?->id)->keyBy('group_id');
        $inside = DB::table('group_members')->whereIn('group_id', $others->keys())->whereIn('user_id', $people)->get(['group_id', 'user_id']);

        foreach ($inside->groupBy('group_id') as $id => $members) {
            Groups::remove($others[$id]->group, $members->pluck('user_id')->all());
        }

        if ($to) {
            Groups::add($to->group, $people);
        }
    }

    /**
     * Inside the transaction of the change, or two changes at the same moment could leave the last word to the first one.
     *
     * @param  Collection<int, User>  $people
     */
    private static function settle(Activity $activity, Collection $people, bool $chosen): void
    {
        // Both remember the old groups for the rest of the request.
        $people->each->unsetRelation('groups');
        Facts::forget();

        if ($activity->completion_rule === CompletionRule::Submitted) {
            $people->each(fn (User $person) => $chosen
                ? Completion::record($activity, $person, 'submitted')
                : Completion::forget($activity, $person));
        }
    }

    /** Keeps only the members who are students of the course now. */
    private static function students(Course $course): Closure
    {
        return fn ($members) => $members->whereIn('users.id', GradeBook::students($course)->reorder()->select('users.id'));
    }
}
