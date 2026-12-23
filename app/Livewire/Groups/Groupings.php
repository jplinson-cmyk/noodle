<?php

namespace App\Livewire\Groups;

use App\Groups\Groups;
use App\Models\Course;
use App\Models\Grouping;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Named sets of groups, so an activity can use only some of them. */
#[Title('Groupings')]
class Groupings extends Component
{
    #[Locked]
    public Course $course;

    /** The grouping in a dialog; null means a new one. */
    #[Locked]
    public ?int $editId = null;

    public string $name = '';

    public ?string $idNumber = '';

    public ?string $description = '';

    /** @var list<int|string> */
    public array $groupIds = [];

    public function mount(Course $course): void
    {
        $this->authorize('viewGroups', $course);

        $this->course = $course;
    }

    public function edit(?int $groupingId = null): void
    {
        $this->authorize('manageGroups', $this->course);

        $grouping = $groupingId === null ? new Grouping : $this->grouping($groupingId);

        $this->editId = $grouping->id;
        $this->name = (string) $grouping->name;
        $this->idNumber = $grouping->id_number;
        $this->description = $grouping->description;
        $this->resetValidation();

        Flux::modal('grouping-form')->show();
    }

    public function save(): void
    {
        $this->authorize('manageGroups', $this->course);

        $grouping = $this->editId === null ? null : $this->grouping($this->editId);
        $this->name = trim($this->name);

        $this->validate([
            'name' => ['required', 'string', 'max:150', Rule::unique('groupings', 'name')->where('course_id', $this->course->id)->ignore($grouping)],
            'idNumber' => ['nullable', 'string', 'max:100'],
            'description' => ['nullable', 'string', 'max:10000'],
        ], attributes: ['idNumber' => __('grouping ID number')]);

        $values = ['name' => $this->name, 'id_number' => $this->idNumber ?: null, 'description' => $this->description ?: null];
        $grouping ? $grouping->update($values) : $grouping = $this->course->groupings()->create($values);
        $this->editId = $grouping->id;

        Flux::modal('grouping-form')->close();
        Flux::toast(variant: 'success', text: __('Grouping saved.'));
    }

    public function chooseGroups(int $groupingId): void
    {
        $this->authorize('manageGroups', $this->course);

        $grouping = $this->grouping($groupingId);
        $this->editId = $grouping->id;
        $this->name = $grouping->name;
        $this->groupIds = $grouping->groups()->pluck('groups.id')->all();

        Flux::modal('grouping-groups')->show();
    }

    public function saveGroups(): void
    {
        $this->authorize('manageGroups', $this->course);

        // Only groups of this course, whatever ids arrive.
        $this->grouping((int) $this->editId)->groups()->sync(
            $this->course->groups()->whereIn('id', array_map(intval(...), $this->groupIds))->pluck('id'),
        );

        Flux::modal('grouping-groups')->close();
        Flux::toast(variant: 'success', text: __('Groups saved.'));
    }

    public function remove(int $groupingId): void
    {
        $this->authorize('manageGroups', $this->course);

        Groups::deleteGrouping($this->grouping($groupingId))
            ? Flux::toast(text: __('Grouping deleted. Its groups are kept.'))
            : Flux::toast(variant: 'danger', text: __('An activity or the course settings still use this grouping. Choose another there first.'));
    }

    public function render(): View
    {
        $this->authorize('viewGroups', $this->course);

        $groups = Groups::courseChoices(Auth::user(), $this->course);

        return view('livewire.groups.groupings', [
            'groupings' => $this->course->groupings()->with(['groups' => fn ($query) => $query->whereKey($groups->modelKeys())])->get(),
            'groups' => $groups,
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }

    private function grouping(int $id): Grouping
    {
        return $this->course->groupings()->findOrFail($id);
    }
}
