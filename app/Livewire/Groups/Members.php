<?php

namespace App\Livewire\Groups;

use App\Groups\Groups;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\User;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Two lists: who is in the group, and who could be. */
#[Title('Add or remove group members')]
class Members extends Component
{
    #[Locked]
    public Course $course;

    #[Locked]
    public Group $group;

    public string $findMembers = '';

    public string $findPotential = '';

    /** @var list<int|string> */
    public array $leaving = [];

    /** @var list<int|string> */
    public array $joining = [];

    public function mount(Course $course, Group $group): void
    {
        $this->authorize('manageGroups', $course);
        abort_unless($group->course_id === $course->id, 404);

        $this->course = $course;
        $this->group = $group;
    }

    public function add(): void
    {
        $this->authorize('manageGroups', $this->course);

        Groups::add($this->group, array_map(intval(...), $this->joining));
        $this->joining = [];
    }

    public function drop(): void
    {
        $this->authorize('manageGroups', $this->course);

        Groups::remove($this->group, array_map(intval(...), $this->leaving));
        $this->leaving = [];
    }

    public function render(): View
    {
        $this->authorize('manageGroups', $this->course);

        return view('livewire.groups.members', [
            'members' => $this->people(true, $this->findMembers),
            'potential' => $this->people(false, $this->findPotential),
            // How many groups each person is in already, shown beside the name.
            'counts' => DB::table('group_members')->whereIn('group_id', $this->course->groups()->select('id'))
                ->groupBy('user_id')->selectRaw('user_id, count(*) as n')->pluck('n', 'user_id'),
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }

    /** @return Collection<string, Collection<int, Enrolment>> enrolments by role */
    private function people(bool $inside, string $search): Collection
    {
        $members = DB::table('group_members')->where('group_id', $this->group->id)->select('user_id');

        return $this->course->enrolments()->whereNull('ended_at')->with('user')
            ->{$inside ? 'whereIn' : 'whereNotIn'}('user_id', $members)
            ->when(trim($search) !== '', fn (Builder $query) => $query->whereHas('user', fn (Builder $user) => $user
                ->where(fn (Builder $match) => $match->whereLike('name', '%'.trim($search).'%')->orWhereLike('email', '%'.trim($search).'%'))))
            ->orderBy(User::select('name')->whereColumn('users.id', 'enrolments.user_id'))
            ->get()->groupBy(fn (Enrolment $enrolment) => Str::plural($enrolment->role->label()));
    }
}
