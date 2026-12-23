<?php

namespace App\Livewire\Grades;

use App\Audit\Audit;
use App\Models\Activity;
use App\Models\Course;
use App\Models\GradeItem;
use App\Models\Outcome;
use App\Models\Scale;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** What the course teaches, and the activities where each outcome is practised. Everyone in the course can read it. */
class OutcomeList extends Component
{
    #[Locked]
    public Course $course;

    #[Locked]
    public ?int $outcomeId = null;

    public string $name = '';

    public string $short_name = '';

    public string $description = '';

    public string $scale_id = '';

    /** @var list<string> activity ids */
    public array $linked = [];

    public function mount(Course $course): void
    {
        $this->course = $course;
        $this->authorize('view', $course);
    }

    public function newOutcome(): void
    {
        $this->authorizeEditing();
        $this->resetValidation();
        $this->reset('outcomeId', 'name', 'short_name', 'description', 'scale_id', 'linked');
        $this->modal('outcome')->show();
    }

    public function editOutcome(int $id): void
    {
        $this->authorizeEditing();
        $outcome = $this->outcome($id);

        $this->resetValidation();
        $this->outcomeId = $outcome->id;
        $this->name = $outcome->name;
        $this->short_name = $outcome->short_name;
        $this->description = (string) $outcome->description;
        $this->scale_id = (string) $outcome->scale_id;
        $this->linked = $outcome->activities()->pluck('activities.id')->map(strval(...))->all();
        $this->modal('outcome')->show();
    }

    public function save(): void
    {
        $this->authorizeEditing();
        $outcome = $this->outcomeId === null ? new Outcome(['course_id' => $this->course->id]) : $this->outcome($this->outcomeId);

        $data = $this->validate([
            'name' => ['required', 'string', 'max:200'],
            'short_name' => ['required', 'string', 'max:60'],
            'description' => ['nullable', 'string', 'max:20000'],
            'scale_id' => ['nullable', Rule::in(Scale::for($this->course)->pluck('id'))],
            'linked' => ['array'],
            'linked.*' => [Rule::in($this->course->activities()->pluck('id'))],
        ], attributes: ['scale_id' => __('scale'), 'linked.*' => __('activity')]);

        $outcome->fill(['scale_id' => $data['scale_id'] ?: null] + collect($data)->only('name', 'short_name', 'description')->all())->save();
        $outcome->activities()->sync($data['linked']);
        Audit::log('outcome.saved', $outcome, $this->course, ['name' => $outcome->name]);

        $this->modal('outcome')->close();
        Flux::toast(variant: 'success', text: __('Learning outcome saved.'));
    }

    public function deleteOutcome(int $id): void
    {
        $this->authorizeEditing();
        $outcome = $this->outcome($id);

        $outcome->activities()->detach();
        $outcome->delete();
        Audit::log('outcome.deleted', $outcome, $this->course, ['name' => $outcome->name]);
        Flux::toast(text: __('Learning outcome deleted.'));
    }

    public function render(): View
    {
        $this->authorize('view', $this->course);
        $user = Auth::user();

        return view('livewire.grades.outcomes', [
            'heading' => __('Learning outcomes'),
            'outcomes' => Outcome::where('course_id', $this->course->id)->orderBy('short_name')->orderBy('id')
                ->with(['scale' => fn ($q) => $q->withTrashed(), 'activities' => fn ($q) => $q->visibleTo($user)->orderBy('title')])->get(),
            'manages' => $user->can('create', [GradeItem::class, $this->course]),
            'staff' => $user->can('viewGradebook', $this->course),
            'activities' => $this->course->activities()->orderBy('title')->get(['id', 'title', 'type', 'course_id']),
            'scales' => Scale::for($this->course)->get(),
        ])->title(__('Learning outcomes').': '.$this->course->title)->layoutData(['course' => $this->course]);
    }

    private function authorizeEditing(): void
    {
        $this->authorize('create', [GradeItem::class, $this->course]);
    }

    private function outcome(int $id): Outcome
    {
        return Outcome::where('course_id', $this->course->id)->findOrFail($id);
    }
}
