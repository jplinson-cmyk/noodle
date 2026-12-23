<?php

namespace App\Livewire\Admin\People;

use App\Accounts\CustomFields;
use App\Audit\Audit;
use App\Models\ProfileField;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('User profile fields')]
class ProfileFields extends Component
{
    #[Locked]
    public ?int $editing = null;

    public string $name = '';

    public string $shortname = '';

    public string $type = 'text';

    /** One choice per line. */
    public string $options = '';

    public bool $required = false;

    public bool $locked = false;

    public string $visibility = 'user';

    public bool $uniqueValues = false;

    public bool $onSignup = false;

    /** "1" for a tick box that starts ticked. */
    public string $defaultValue = '';

    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function open(?int $id = null): void
    {
        $field = $id ? ProfileField::findOrFail($id) : new ProfileField(['type' => 'text']);
        $this->resetErrorBag();
        $this->editing = $id;
        $this->name = (string) $field->name;
        $this->shortname = (string) $field->shortname;
        $this->type = $field->type;
        $this->options = implode("\n", $field->options ?? []);
        $this->required = $field->required;
        $this->locked = $field->locked;
        $this->visibility = $field->visibility;
        $this->uniqueValues = $field->unique_values;
        $this->onSignup = $field->on_signup;
        $this->defaultValue = (string) $field->default_value;
        Flux::modal('profile-field')->show();
    }

    public function save(): void
    {
        $field = $this->editing ? ProfileField::findOrFail($this->editing) : new ProfileField;

        // Answers were checked against the old type, so the type stays.
        $this->type = $field->exists ? $field->type : $this->type;

        $input = $this->validate([
            'name' => ['required', 'string', 'max:150'],
            'shortname' => ['required', 'string', 'max:50', 'regex:/^[a-z][a-z0-9_]*$/D', Rule::unique(ProfileField::class)->ignore($this->editing)],
            'type' => ['required', Rule::in(array_keys(ProfileField::TYPES))],
            'options' => [Rule::requiredIf($this->type === 'menu'), 'nullable', 'string', 'max:5000'],
            'required' => ['boolean'],
            'locked' => ['boolean'],
            'visibility' => ['required', Rule::in(array_keys(ProfileField::VISIBILITIES))],
            'uniqueValues' => ['boolean'],
            'onSignup' => ['boolean'],
        ], ['shortname.regex' => __('Use small letters, numbers and _ only, starting with a letter.')]);

        $input['options'] = $this->type === 'menu'
            ? array_values(array_unique(array_filter(array_map(trim(...), preg_split('/\R/u', $input['options'])), fn (string $option) => $option !== '')))
            : null;
        $input['unique_values'] = $input['uniqueValues'] && in_array($this->type, ProfileField::UNIQUE_TYPES, true);
        $input['on_signup'] = $input['onSignup'];
        unset($input['uniqueValues'], $input['onSignup']);

        // The default has to be an answer the field itself would take. One answer for everybody cannot also be unique.
        $rules = CustomFields::rules(collect([new ProfileField(['unique_values' => false] + $input)]), false, prefix: '');
        $default = $this->validate(['defaultValue' => $rules[$input['shortname']]], attributes: ['defaultValue' => __('default')])['defaultValue'];
        $input['default_value'] = $input['unique_values'] || $default === '' ? null : $default;

        DB::transaction(function () use ($field, $input) {
            $field->position = $field->exists ? $field->position : (int) ProfileField::max('position') + 1;
            $field->fill($input)->save();
            Audit::log($field->wasRecentlyCreated ? 'profile_field.created' : 'profile_field.updated', $field, data: ['name' => $field->name]);
        });

        Flux::modal('profile-field')->close();
        Flux::toast(variant: 'success', text: __('Field saved.'));
    }

    public function moveUp(int $id): void
    {
        $this->move($id, -1);
    }

    public function moveDown(int $id): void
    {
        $this->move($id, 1);
    }

    public function delete(int $id): void
    {
        $field = ProfileField::findOrFail($id);

        DB::transaction(function () use ($field) {
            $count = $field->values()->delete();
            Audit::log('profile_field.deleted', $field, data: ['name' => $field->name, 'answers' => $count]);
            $field->delete();
        });

        Flux::toast(variant: 'success', text: __('Field deleted.'));
    }

    public function render(): View
    {
        return view('livewire.admin.people.profile-fields', [
            'fields' => ProfileField::withCount('values')->orderBy('position')->orderBy('id')->get(),
        ]);
    }

    private function move(int $id, int $step): void
    {
        $fields = CustomFields::all()->all();
        $from = array_search($id, array_column($fields, 'id'), true);

        if ($from === false || ! isset($fields[$from + $step])) {
            return;
        }

        [$fields[$from], $fields[$from + $step]] = [$fields[$from + $step], $fields[$from]];

        DB::transaction(function () use ($fields) {
            foreach ($fields as $position => $field) {
                $field->update(['position' => $position]);
            }
        });
    }
}
