<?php

namespace Addons\Groupchoice;

use Addons\Groupchoice\Models\Choice;
use Addons\Groupchoice\Models\Option;
use App\Activities\ActivityType;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Group;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class GroupchoiceType extends ActivityType
{
    public function key(): string
    {
        return 'groupchoice';
    }

    public function label(): string
    {
        return __('Choose a group');
    }

    public function description(): string
    {
        return __('Students put themselves in one of the groups you offer, as long as it has places left.');
    }

    public function icon(): string
    {
        return 'user-group';
    }

    public function category(): string
    {
        return 'collaboration';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function completionLabel(string $rule): string
    {
        return $rule === 'submitted' ? __('Choose a group') : parent::completionLabel($rule);
    }

    /** offered holds group ids, and places a number for each group id. */
    public function defaults(): array
    {
        return ['may_change' => true, 'shows' => 'counts', 'offered' => [], 'places' => []];
    }

    public function rules(): array
    {
        return [
            'may_change' => ['boolean'],
            'shows' => ['required', Rule::in(['counts', 'names'])],
            'offered' => ['array', 'max:1000'],
            'offered.*' => ['integer'],
            'places' => ['array', 'max:1000'],
            'places.*' => ['nullable', 'integer', 'between:1,9999'],
        ];
    }

    public function settingsView(): string
    {
        return 'groupchoice::settings';
    }

    public function load(Activity $a): array
    {
        $places = Option::where('activity_id', $a->id)->pluck('places', 'group_id');

        return [
            ...Choices::settings($a)->only('may_change', 'shows'),
            // Text, because the boxes on the form are compared as text.
            'offered' => $places->keys()->map(strval(...))->all(),
            'places' => $places->all(),
        ];
    }

    /** Also makes the options of a copy: groups that are not in its course are left out. */
    public function save(Activity $a, array $settings): void
    {
        $groups = $a->course->groups()->findMany($settings['offered']);

        if ($outside = $groups->diff(Groups::in($a))->first()) {
            throw ValidationException::withMessages(['settings.offered' => __('":group" is not in the grouping of this activity. Take its tick away, or choose another grouping under Common settings.', ['group' => $outside->name])]);
        }

        Choice::updateOrCreate(['activity_id' => $a->id], Arr::only($settings, ['may_change', 'shows']));

        // Waits for students who are choosing now. Without it both sides could wait for each other.
        $before = Choices::locked($a)->pluck('group_id');
        Option::where('activity_id', $a->id)->whereNotIn('group_id', $groups->modelKeys())->delete();
        Option::upsert($groups->map(fn (Group $group) => [
            'activity_id' => $a->id,
            'group_id' => $group->id,
            'places' => (int) ($settings['places'][$group->id] ?? 0) ?: null,
        ])->all(), ['activity_id', 'group_id'], ['places']);

        // People can be in a new group already, and those in a group that is not offered any more have to choose again.
        if ($a->completion_rule === CompletionRule::Submitted && $before->sort()->values()->all() !== collect($groups->modelKeys())->sort()->values()->all()) {
            Completion::recheck($a);
        }
    }

    public function component(): string
    {
        return 'groupchoice::view';
    }

    public function staffLinks(Activity $a): array
    {
        return [['label' => __('Members'), 'url' => route('groupchoice.members', $a)]];
    }

    /** Whoever is in one of the groups, however they got there. */
    public function submitters(Activity $a): array
    {
        return DB::table('group_members')->whereIn('group_id', Option::where('activity_id', $a->id)->select('group_id'))
            ->distinct()->pluck('user_id')->all();
    }
}
