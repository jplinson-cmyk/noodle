<?php

namespace App\Livewire\Groups;

use App\Groups\Groups;
use App\Models\Course;
use App\Models\User;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;

/** Every group with its members, and who has no group. */
#[Title('Groups overview')]
class Overview extends Component
{
    #[Locked]
    public Course $course;

    #[Url]
    public string $grouping = '';

    #[Url]
    public string $group = '';

    public function mount(Course $course): void
    {
        $this->authorize('viewGroups', $course);

        $this->course = $course;
    }

    public function render(): View
    {
        $this->authorize('viewGroups', $this->course);

        $all = Groups::courseChoices(Auth::user(), $this->course);
        $groups = $this->course->groups()->whereKey($all->modelKeys())
            ->when($this->grouping !== '', fn (Builder $query) => $query->whereHas('groupings', fn (Builder $grouping) => $grouping->whereKey((int) $this->grouping)))
            ->when($this->group !== '', fn (Builder $query) => $query->whereKey((int) $this->group))
            ->with(['groupings', 'members' => fn ($members) => $members->orderBy('name')])
            ->get()->sortBy('name', SORT_NATURAL);

        return view('livewire.groups.overview', [
            'groups' => $groups,
            'allGroups' => $all,
            'groupings' => $this->course->groupings()->get(),
            // Someone who reaches only their own groups does not reach people without one.
            'without' => $this->grouping === '' && $this->group === '' && ! Groups::ownOnly(Auth::user(), $this->course) ? User::query()
                ->whereIn('id', $this->course->enrolments()->active()->select('user_id'))
                ->whereNotIn('id', DB::table('group_members')->whereIn('group_id', $all->modelKeys())->select('user_id'))
                ->orderBy('name')->get(['id', 'name']) : null,
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }
}
