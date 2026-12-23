<?php

namespace App\Livewire\Records;

use App\Models\Activity;
use App\Models\Record;
use App\Models\RecordField;
use App\Records\Fields;
use App\Records\Records;
use App\Records\Spreadsheet;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\WithFileUploads;

/** Add many entries at once from a CSV file. */
class RecordImport extends DatabasePage
{
    use WithFileUploads;

    public mixed $csv = null;

    /** Empty means the entries are for everyone. */
    public ?string $group = '';

    public function mount(Activity $activity): void
    {
        $this->check();
    }

    protected function allow(): void
    {
        Gate::authorize('moderate', [Record::class, $this->activity]);
    }

    public function importRows(): void
    {
        $this->validate([
            'csv' => ['required', 'file', 'max:2048', 'extensions:csv,txt'],
            'group' => ['nullable', Rule::in(Records::groupsToAddFor(Auth::user(), $this->activity)->modelKeys())],
        ], attributes: ['csv' => __('CSV file'), 'group' => __('group')]);

        $added = Spreadsheet::import($this->activity, Auth::user(), $this->csv->getRealPath(), ((int) $this->group) ?: null);
        $this->reset('csv');

        Flux::toast(variant: 'success', text: trans_choice('{1} One entry added.|[2,*] :count entries added.', $added));
        $this->redirectRoute('activities.show', $this->activity, navigate: true);
    }

    public function render(): View
    {
        [$files, $columns] = $this->fields()->partition(fn (RecordField $field) => in_array($field->type, Fields::FILES, true));

        return $this->page('record-import', __('Import entries'), [
            'columns' => $columns,
            'missing' => $files->where('is_required', true)->pluck('name'),
            'groups' => Records::groupsToAddFor(Auth::user(), $this->activity),
            'types' => Fields::types(),
        ]);
    }
}
