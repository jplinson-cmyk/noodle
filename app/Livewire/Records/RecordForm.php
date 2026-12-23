<?php

namespace App\Livewire\Records;

use App\Files\AllowedFile;
use App\Models\Activity;
use App\Models\Record;
use App\Models\RecordField;
use App\Records\Fields;
use App\Records\Records;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\WithFileUploads;

/** Add or change one entry. */
class RecordForm extends DatabasePage
{
    use WithFileUploads;

    #[Locked]
    public ?int $entry = null;

    /** @var array<string, mixed> answers, by Fields::key() */
    public array $values = [];

    /** @var array<string, mixed> new files, by Fields::key() */
    public array $uploads = [];

    /** @var array<int, mixed> file fields to empty, by Fields::key() */
    public array $cleared = [];

    public ?string $group = '';

    public function mount(Activity $activity, ?int $entry = null): void
    {
        $this->entry = $entry;
        $this->check();
        $this->start();
    }

    protected function allow(): void
    {
        $this->entry === null
            ? Gate::authorize('create', [Record::class, $this->activity])
            : Gate::authorize('update', $this->record());
    }

    public function save(bool $another = false): void
    {
        $fields = $this->fields();
        $record = $this->entry === null ? null : $this->record();
        $groups = Records::groupsToAddFor(Auth::user(), $this->activity)->modelKeys();
        $staff = Auth::user()->can('moderate', [Record::class, $this->activity]);

        // An entry keeps its group when its author has left that group.
        if ($record?->group_id) {
            $groups[] = $record->group_id;
        }

        if ($this->group === '' && ! $staff && count($groups) === 1) {
            $this->group = (string) $groups[0];
        }

        $cleared = array_values(array_filter($this->cleared, is_string(...)));
        $valid = $this->validate([
            'group' => [$staff || $groups === [] ? 'nullable' : 'required', Rule::in($groups)],
            ...Fields::rules($fields),
            ...$this->fileRules($record, $cleared),
        ], Fields::messages(), ['group' => __('group'), ...Fields::names($fields), ...Fields::names($fields, 'uploads.')]);

        $saved = Records::save(
            $this->activity, Auth::user(), $valid['values'] ?? [], array_filter($valid['uploads'] ?? []), $cleared,
            ((int) ($valid['group'] ?? 0)) ?: null, $record,
        );

        Flux::toast(variant: 'success', text: $saved->is_approved ? __('Entry saved.') : __('Entry saved. Others see it once a teacher approves it.'));

        // The form is emptied, so a second click cannot add the same entry again.
        $this->entry = null;
        $this->start();

        if ($another && $record === null) {
            $create = Gate::inspect('create', [Record::class, $this->activity]);

            if ($create->allowed()) {
                $this->dispatch('entry-saved');

                return;
            }
        }

        $this->redirectRoute('records.entry', [$this->activity, $saved->id], navigate: true);
    }

    public function render(): View
    {
        $record = $this->entry === null ? null : $this->record();
        $groups = Records::groupsToAddFor(Auth::user(), $this->activity);

        return $this->page('record-form', $record ? __('Edit entry') : __('Add entry'), [
            'record' => $record,
            'groups' => $groups,
            'staff' => Auth::user()->can('moderate', [Record::class, $this->activity]),
        ]);
    }

    private function start(): void
    {
        $record = $this->entry === null ? null : $this->record();
        $answers = $record?->values->pluck('value', 'record_field_id');
        [$files, $others] = $this->fields()->partition(fn (RecordField $field) => in_array($field->type, Fields::FILES, true));

        $this->values = $others->mapWithKeys(fn (RecordField $field) => [Fields::key($field) => Fields::input($field, $answers?->get($field->id))])->all();
        $this->uploads = $files->mapWithKeys(fn (RecordField $field) => [Fields::key($field) => null])->all();
        $this->cleared = [];
        $this->group = (string) $record?->group_id;
        $this->resetValidation();
    }

    /**
     * @param  list<string>  $cleared
     * @return array<string, list<mixed>>
     */
    private function fileRules(?Record $record, array $cleared): array
    {
        $kept = $record?->values->pluck('record_field_id')->all() ?? [];

        return $this->fields()->whereIn('type', Fields::FILES)->mapWithKeys(function (RecordField $field) use ($kept, $cleared) {
            $key = Fields::key($field);
            $has = in_array($field->id, $kept) && ! in_array($key, $cleared, true);

            return ["uploads.{$key}" => [
                'bail',
                $field->is_required && ! $has ? 'required' : 'nullable',
                new AllowedFile($this->activity->course),
                ...($field->type === 'picture' ? ['mimes:jpg,jpeg,png,gif,webp'] : []),
            ]];
        })->all();
    }

    private function record(): Record
    {
        return Records::visible(Auth::user(), $this->activity)->with('values', 'files', 'user')->findOrFail($this->entry)
            ->setRelation('activity', $this->activity);
    }
}
