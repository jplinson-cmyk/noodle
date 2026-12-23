<?php

namespace App\Livewire\Records;

use App\Models\Activity;
use App\Models\RecordField;
use App\Records\Fields;
use App\Records\Templates;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;

/** Where teachers decide what an entry consists of. */
class FieldEditor extends DatabasePage
{
    /** The field in the form, or null for a new one. */
    #[Locked]
    public ?int $editing = null;

    #[Locked]
    public string $type = '';

    public string $name = '';

    public ?string $description = '';

    public bool $is_required = false;

    /** One on each line. */
    public ?string $choices = '';

    public string $sort_by = 'added';

    public string $sort_order = 'asc';

    public function mount(Activity $activity): void
    {
        $this->check();
        $this->readSorting();
    }

    protected function allow(): void
    {
        Gate::authorize('update', $this->activity);
    }

    public function addField(string $type): void
    {
        abort_unless(array_key_exists($type, Fields::types()), 404);

        $this->resetValidation();
        $this->reset('editing', 'name', 'description', 'is_required', 'choices');
        $this->type = $type;
        Flux::modal('record-field')->show();
    }

    public function editField(int $id): void
    {
        $field = $this->field($id);

        $this->resetValidation();
        $this->editing = $field->id;
        $this->fill($field->only('type', 'name', 'description', 'is_required'));
        $this->choices = implode("\n", $field->choices ?? []);
        Flux::modal('record-field')->show();
    }

    public function saveField(): void
    {
        $this->resetValidation();

        $values = Fields::definition([
            ...$this->only('type', 'name', 'description', 'is_required'),
            'choices' => preg_split('/\s*\R\s*/', trim((string) $this->choices), flags: PREG_SPLIT_NO_EMPTY),
        ]);

        DB::transaction(function () use ($values) {
            $set = $this->activity->recordSet()->lockForUpdate()->firstOrFail();
            $field = $this->editing === null ? null : $this->field($this->editing);
            $others = $set->fields->where('id', '!=', $field?->id);

            if ($others->contains(fn (RecordField $other) => Str::lower($other->name) === Str::lower($values['name']))) {
                throw ValidationException::withMessages(['name' => __('Another field already has this name.')]);
            }

            if (! $field && $others->count() >= Fields::MOST) {
                throw ValidationException::withMessages(['name' => __('A database can have at most :number fields.', ['number' => Fields::MOST])]);
            }

            if (! $field) {
                $set->fields()->create([...$values, 'position' => (int) $others->max('position') + 1]);

                return;
            }

            if ($field->name !== $values['name']) {
                Templates::rename($set, $field->name, $values['name']);
            }

            $field->update($values);
        });

        $this->activity->unsetRelation('recordSet');
        $this->reset('editing', 'name');
        Flux::modal('record-field')->close();
        Flux::toast(variant: 'success', text: __('Field saved.'));
    }

    /** The answers stay in the database but are no longer shown anywhere. */
    public function removeField(int $id): void
    {
        $field = $this->field($id);

        DB::transaction(function () use ($field) {
            $this->activity->recordSet()->where('sort_by', (string) $field->id)->update(['sort_by' => 'added']);
            $field->delete();
        });

        $this->activity->unsetRelation('recordSet');
        $this->readSorting();
        Flux::toast(variant: 'success', text: __('Field deleted.'));
    }

    public function moveField(int $id, int $steps): void
    {
        $fields = $this->fields()->values();
        $from = $fields->search(fn (RecordField $field) => $field->id === $id);
        $to = $from + ($steps <=> 0);

        abort_if($from === false, 404);

        if ($fields->has($to)) {
            [$fields[$from], $fields[$to]] = [$fields[$to], $fields[$from]];
            DB::transaction(fn () => $fields->each(fn (RecordField $field, int $index) => $field->update(['position' => $index + 1])));
            $this->activity->unsetRelation('recordSet');
        }
    }

    public function saveSorting(): void
    {
        $this->validate([
            'sort_by' => ['required', Rule::in([
                'added', 'changed', 'author', ...$this->fields()->whereNotIn('type', Fields::FILES)->modelKeys(),
            ])],
            'sort_order' => ['required', Rule::in(['asc', 'desc'])],
        ]);

        $this->activity->recordSet->update(['sort_by' => $this->sort_by, 'sort_descending' => $this->sort_order === 'desc']);
        Flux::toast(variant: 'success', text: __('Sorting saved.'));
    }

    public function render(): View
    {
        return $this->page('field-editor', __('Fields'), ['types' => Fields::types()]);
    }

    private function readSorting(): void
    {
        $this->sort_by = $this->activity->recordSet->sort_by;
        $this->sort_order = $this->activity->recordSet->sort_descending ? 'desc' : 'asc';
    }

    private function field(int $id): RecordField
    {
        return $this->activity->recordSet->fields()->findOrFail($id);
    }
}
