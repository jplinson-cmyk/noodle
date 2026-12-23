<?php

namespace App\Livewire\Grades;

use App\Audit\Audit;
use App\Models\Course;
use App\Models\GradeItem;
use App\Models\Scale;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The scales of one course, or of the whole site when opened without a course. */
class ScaleList extends Component
{
    #[Locked]
    public ?Course $course = null;

    #[Locked]
    public ?int $scaleId = null;

    public string $name = '';

    /** One word on each line, lowest first. */
    public string $words = '';

    public string $description = '';

    public function mount(?Course $course = null): void
    {
        $this->course = $course?->exists ? $course : null;
        $this->allow();
    }

    public function hydrate(): void
    {
        $this->allow();
    }

    public function newScale(): void
    {
        $this->resetValidation();
        $this->reset('scaleId', 'name', 'words', 'description');
        $this->modal('scale')->show();
    }

    public function editScale(int $id): void
    {
        $scale = $this->own($id);

        $this->resetValidation();
        $this->scaleId = $scale->id;
        $this->name = $scale->name;
        $this->words = implode("\n", $scale->words);
        $this->description = (string) $scale->description;
        $this->modal('scale')->show();
    }

    public function save(): void
    {
        $scale = $this->scaleId === null ? new Scale(['course_id' => $this->course?->id]) : $this->own($this->scaleId);

        $this->validate([
            'name' => ['required', 'string', 'max:150'],
            'words' => ['required', 'string', 'max:5000'],
            'description' => ['nullable', 'string', 'max:5000'],
        ]);

        $words = array_values(array_filter(array_map(trim(...), preg_split('/\R/', $this->words)), fn (string $word) => $word !== ''));

        if (count($words) < 2 || count($words) !== count(array_unique($words))) {
            throw ValidationException::withMessages(['words' => __('Write at least two different words, one on each line.')]);
        }

        // A grade is a place in the list, so changing how many there are would change every grade.
        if ($scale->exists && count($words) !== count($scale->words) && $scale->inUse()) {
            throw ValidationException::withMessages(['words' => __('This scale is in use. You can rename its words, but not add or remove any.')]);
        }

        $scale->fill(['name' => trim($this->name), 'words' => $words, 'description' => trim($this->description) ?: null])->save();
        Audit::log('scale.saved', $scale, $this->course, ['name' => $scale->name, 'words' => $words]);

        $this->modal('scale')->close();
        Flux::toast(variant: 'success', text: __('Scale saved.'));
    }

    public function deleteScale(int $id): void
    {
        $scale = $this->own($id);

        if ($scale->inUse()) {
            Flux::toast(variant: 'danger', text: __('This scale is in use, so it cannot be deleted.'));

            return;
        }

        $scale->delete();
        Audit::log('scale.deleted', $scale, $this->course, ['name' => $scale->name]);
        Flux::toast(text: __('Scale deleted.'));
    }

    public function render(): View
    {
        return view('livewire.grades.scales', [
            'heading' => __('Scales'),
            'own' => Scale::where('course_id', $this->course?->id)->orderBy('name')->get(),
            'shared' => $this->course ? Scale::whereNull('course_id')->orderBy('name')->get() : collect(),
        ])->title(__('Scales'))->layoutData(['course' => $this->course]);
    }

    private function allow(): void
    {
        $this->course
            ? $this->authorize('create', [GradeItem::class, $this->course])
            : abort_unless(Auth::user()->isAdmin(), 403);
    }

    private function own(int $id): Scale
    {
        return Scale::where('course_id', $this->course?->id)->findOrFail($id);
    }
}
