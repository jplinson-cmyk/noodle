<?php

namespace App\Groups;

use App\Models\Activity;
use App\Models\Group;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;

/**
 * The group menu above a list of people's work. In the component: `use PicksGroup;`, wrap the query in
 * limitToGroup(), and put @include('livewire.groups.picker', ['activity' => $activity]) in the view.
 * The choice is remembered for each activity until the person signs out.
 */
trait PicksGroup
{
    /** A group id, or empty for everyone this person may see. */
    public string $group = '';

    public function updatedPicksGroup(string $property): void
    {
        if ($property === 'group' && method_exists($this, 'resetPage')) {
            $this->resetPage();
        }
    }

    /** @return Collection<int, Group> */
    protected function groupChoices(Activity $activity): Collection
    {
        return Groups::choices(Auth::user(), $activity);
    }

    /** The chosen group, or null for everyone this person may see. */
    protected function chosenGroup(Activity $activity): ?int
    {
        $key = "group_choice.{$activity->id}";

        if ($this->group === '' && ! request()->header('X-Livewire')) {
            $this->group = (string) session($key, '');
        }

        // A group that was deleted or that this person has left is no choice any more.
        if (! $this->groupChoices($activity)->contains((int) $this->group)) {
            $this->group = '';
        }

        session([$key => $this->group]);

        return $this->group === '' ? null : (int) $this->group;
    }

    /**
     * @template T of Builder
     *
     * @param  T  $query
     * @return T
     */
    protected function limitToGroup(Builder $query, Activity $activity, string $column = 'user_id'): Builder
    {
        return Groups::limit($query, Auth::user(), $activity, $this->chosenGroup($activity), $column);
    }
}
