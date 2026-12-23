<?php

namespace App\Resources;

use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Choice;
use App\Models\ChoiceAnswer;
use App\Models\ChoiceOption;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** The only writer of choice_answers. Callers authorise first. */
final class Answers
{
    /**
     * Replaces what this person picked.
     *
     * @param  list<int>  $optionIds
     *
     * @throws ValidationException when the pick is not allowed; nothing changes then
     */
    public static function save(Activity $activity, User $user, array $optionIds): void
    {
        DB::transaction(function () use ($activity, $user, $optionIds) {
            // Written first, so two people taking the last place wait for each other instead of both counting it free.
            Choice::whereKey($activity->id)->update(['updated_at' => now()]);

            $choice = Choice::findOrFail($activity->id);
            $mine = $choice->answers()->where('user_id', $user->id)->pluck('choice_option_id');
            $picked = $choice->options()->findMany(array_unique($optionIds));

            $problem = match (true) {
                $mine->isNotEmpty() && ! $choice->allow_update => __('You have already answered, and this choice cannot be changed.'),
                $picked->isEmpty() || $picked->count() !== count(array_unique($optionIds)) => __('Pick one of the options.'),
                ! $choice->multiple && $picked->count() > 1 => __('Pick only one option.'),
                default => null,
            };

            $full = $picked->except($mine->all())->only(self::fullFor($activity, $user))->first();

            if ($problem ?? $full) {
                throw ValidationException::withMessages(['picked' => $problem ?? __('":option" is full. Pick another one.', ['option' => $full->text])]);
            }

            $choice->answers()->where('user_id', $user->id)->whereNotIn('choice_option_id', $picked->modelKeys())->delete();

            foreach ($picked->whereNotIn('id', $mine) as $option) {
                $choice->answers()->create(['choice_option_id' => $option->id, 'user_id' => $user->id]);
            }
        });

        Completion::record($activity, $user, 'submitted');
    }

    /**
     * For staff, who may also change what people cannot change themselves. Someone who has the option already only loses the other one.
     *
     * @param  Builder<ChoiceAnswer>  $answers
     *
     * @throws ValidationException when not everyone fits; nobody is moved then
     */
    public static function move(Activity $activity, Builder $answers, ChoiceOption $to): void
    {
        DB::transaction(function () use ($activity, $answers, $to) {
            // First, for the same reason as in save().
            Choice::whereKey($activity->id)->update(['updated_at' => now()]);

            foreach ($answers->where('choice_option_id', '!=', $to->id)->with('user')->get() as $answer) {
                if ($to->answers()->where('user_id', $answer->user_id)->exists()) {
                    $answer->delete();
                } elseif (in_array($to->id, self::fullFor($activity, $answer->user), true)) {
                    throw ValidationException::withMessages(['moveTo' => __('":option" has too few places left. Nobody was moved.', ['option' => $to->text])]);
                } else {
                    $answer->update(['choice_option_id' => $to->id]);
                }
            }
        });
    }

    /** @param  Builder<ChoiceAnswer>  $answers */
    public static function delete(Activity $activity, Builder $answers): void
    {
        $people = User::whereIn('id', (clone $answers)->select('user_id'))->get();
        $answers->delete();

        if ($activity->completion_rule !== CompletionRule::Submitted) {
            return;
        }

        $left = ChoiceAnswer::where('activity_id', $activity->id)->whereIn('user_id', $people->modelKeys())->pluck('user_id');
        $people->except($left->all())->each(fn (User $person) => Completion::forget($activity, $person));
    }

    /**
     * The options with no place left for this person. In an activity with groups a limit counts for each group
     * on its own, and someone in several groups takes a place in all of them. People without a group share the whole limit.
     *
     * @return list<int> option ids
     */
    public static function fullFor(Activity $activity, User $user): array
    {
        $choice = Choice::findOrFail($activity->id);

        if (! $choice->limit_answers) {
            return [];
        }

        $groups = Groups::mode($activity) === 'none' ? [] : Groups::mine($user, $activity)->modelKeys();

        return collect($groups ?: [null])->flatMap(fn (?int $group) => $choice->options()->where('max_answers', '>', 0)
            ->withCount(['answers' => fn (Builder $answers) => $answers->when($group, fn (Builder $query) => $query
                ->whereIn('user_id', DB::table('group_members')->where('group_id', $group)->select('user_id')))])
            ->get()->filter(fn (ChoiceOption $option) => $option->answers_count >= $option->max_answers)->modelKeys())
            ->unique()->values()->all();
    }

    /**
     * The answers $viewer may see counted. People who left the course are out unless the choice includes them.
     *
     * @return Builder<ChoiceAnswer>
     */
    public static function countable(Activity $activity, User $viewer, ?int $groupId = null): Builder
    {
        $answers = ChoiceAnswer::query()->where('choice_answers.activity_id', $activity->id)
            ->when(! $activity->choice->include_inactive, fn (Builder $query) => $query
                ->whereIn('user_id', self::students($activity)->select('id')));

        return Groups::limit($answers, $viewer, $activity, $groupId);
    }

    /**
     * Active students without an answer.
     *
     * @return Collection<int, User>
     */
    public static function missing(Activity $activity, User $viewer, ?int $groupId = null): Collection
    {
        return Groups::limit(self::students($activity), $viewer, $activity, $groupId, 'users.id')
            ->whereNotIn('id', ChoiceAnswer::where('activity_id', $activity->id)->select('user_id'))
            ->orderBy('name')->get();
    }

    /** @return Builder<User> */
    private static function students(Activity $activity): Builder
    {
        return User::query()->whereNull('suspended_at')->whereHas('enrolments', fn (Builder $enrolment) => $enrolment->active()
            ->where('course_id', $activity->course_id)->where('role', CourseRole::Student));
    }
}
