<?php

namespace App\Livewire\Groups;

use App\Groups\Groups;
use App\Models\Course;
use App\Models\Group;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithFileUploads;

/** The groups of a course: list left, members of the chosen group right. */
#[Title('Groups')]
class Manage extends Component
{
    use WithFileUploads;

    private const COLUMNS = ['name', 'id_number', 'description', 'enrolment_key', 'grouping'];

    #[Locked]
    public Course $course;

    #[Url]
    public ?int $chosen = null;

    /** The group in the form; null means a new one. */
    #[Locked]
    public ?int $editId = null;

    public string $name = '';

    public ?string $idNumber = '';

    public ?string $description = '';

    public bool $messaging = false;

    public string $visibility = 'all';

    public ?string $enrolmentKey = '';

    public $file = null;

    public function mount(Course $course): void
    {
        $this->authorize('viewGroups', $course);

        $this->course = $course;
    }

    public function edit(?int $groupId = null): void
    {
        $this->authorize('manageGroups', $this->course);

        $group = $groupId === null ? new Group : $this->group($groupId);

        $this->editId = $group->id;
        $this->name = (string) $group->name;
        $this->idNumber = $group->id_number;
        $this->description = $group->description;
        $this->messaging = $group->messaging;
        $this->visibility = $group->visibility;
        $this->enrolmentKey = $group->enrolment_key;
        $this->resetValidation();

        Flux::modal('group-form')->show();
    }

    public function save(): void
    {
        $this->authorize('manageGroups', $this->course);

        $group = $this->editId === null ? null : $this->group($this->editId);
        $this->name = trim($this->name);

        $this->validate([
            'name' => ['required', 'string', 'max:150', Rule::unique('groups', 'name')->where('course_id', $this->course->id)->ignore($group)],
            'idNumber' => ['nullable', 'string', 'max:100', Rule::unique('groups', 'id_number')->where('course_id', $this->course->id)->ignore($group)],
            'description' => ['nullable', 'string', 'max:10000'],
            'messaging' => ['boolean'],
            'visibility' => ['required', Rule::in(array_keys(Groups::VISIBILITIES))],
            'enrolmentKey' => ['nullable', 'string', 'min:4', 'max:100'],
        ], attributes: ['idNumber' => __('group ID number'), 'enrolmentKey' => __('enrolment key')]);

        // People joined the group knowing who could see it.
        if ($group && $group->visibility !== $this->visibility && $group->members()->exists()) {
            throw ValidationException::withMessages(['visibility' => __('This cannot change while the group has members.')]);
        }

        $key = $this->key($this->enrolmentKey);
        $this->refuseUsedKey($key, $group, 'enrolmentKey');

        $values = [
            'name' => $this->name,
            'id_number' => $this->idNumber ?: null,
            'description' => $this->description ?: null,
            'messaging' => $this->messaging,
            'visibility' => $this->visibility,
            'enrolment_key' => $key,
        ];

        if ($group) {
            Groups::update($group, $values);
        } else {
            $group = Groups::create($this->course, $values);
        }

        // A second click on Save now updates this group instead of adding another.
        $this->editId = $group->id;
        $this->chosen = $group->id;

        Flux::modal('group-form')->close();
        Flux::toast(variant: 'success', text: __('Group saved.'));
    }

    public function remove(int $groupId): void
    {
        $this->authorize('manageGroups', $this->course);

        if (! Groups::delete($this->group($groupId))) {
            Flux::toast(variant: 'danger', text: __('This group is still used by an activity, so it cannot be deleted.'));

            return;
        }

        $this->chosen = null;
        Flux::toast(text: __('Group deleted. The people stay in the course.'));
    }

    /** One group per row. Rows whose name exists already are skipped. */
    public function importFile(): void
    {
        $this->authorize('manageGroups', $this->course);
        $this->validate(['file' => ['required', 'file', 'extensions:csv,txt', 'max:1024']]);

        $handle = fopen($this->file->getRealPath(), 'r');
        $head = array_map(fn (?string $cell) => Str::snake(Str::lower(trim((string) $cell, " \u{FEFF}"))), fgetcsv($handle, escape: '') ?: []);

        if (! in_array('name', $head, true)) {
            throw ValidationException::withMessages(['file' => __('The first row must hold column names, with at least "name".')]);
        }

        $names = $this->course->groups()->pluck('name')->map(Str::lower(...))->all();
        [$made, $skipped] = [0, 0];

        while (($cells = fgetcsv($handle, escape: '')) !== false && $made + $skipped < 1000) {
            $row = array_intersect_key(array_combine($head, array_pad(array_slice($cells, 0, count($head)), count($head), null)), array_flip(self::COLUMNS));
            $row = array_map(fn (?string $cell) => trim(str_replace("\0", '', (string) $cell)), $row); // PostgreSQL drops everything after a zero byte
            $valid = $row['name'] !== '' && Str::length($row['name']) <= 150 && ! in_array(Str::lower($row['name']), $names, true)
                && collect($row)->every(fn (string $cell) => mb_check_encoding($cell, 'UTF-8') && Str::length($cell) <= 10000)
                && Str::length($row['id_number'] ?? '') <= 100 && Str::length($row['grouping'] ?? '') <= 150;

            if (! $valid) {
                $skipped += $cells === [null] ? 0 : 1;

                continue;
            }

            $key = $this->key($row['enrolment_key'] ?? null);
            $group = Groups::create($this->course, [
                'name' => $row['name'],
                'id_number' => ($row['id_number'] ?? '') ?: null,
                'description' => ($row['description'] ?? '') ?: null,
                'enrolment_key' => $this->usedKey($key, null) ? null : $key,
            ]);

            if (($row['grouping'] ?? '') !== '') {
                $this->course->groupings()->firstOrCreate(['name' => $row['grouping']])->groups()->attach($group);
            }

            $names[] = Str::lower($row['name']);
            $made++;
        }

        fclose($handle);
        $this->reset('file');

        Flux::modal('group-import')->close();
        Flux::toast(variant: $skipped ? 'warning' : 'success', text: __('Groups made: :made. Rows skipped: :skipped.', ['made' => $made, 'skipped' => $skipped]));
    }

    public function render(): View
    {
        $this->authorize('viewGroups', $this->course);

        $groups = Groups::courseChoices(Auth::user(), $this->course)->loadCount('members');
        $open = $groups->firstWhere('id', $this->chosen) ?? $groups->first();

        return view('livewire.groups.manage', [
            'groups' => $groups,
            'open' => $open,
            'members' => $open ? $open->members()->orderBy('name')->get() : collect(),
            'roles' => $open ? $this->course->enrolments()->whereIn('user_id', $open->members()->select('users.id'))->pluck('role', 'user_id') : collect(),
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }

    private function group(int $id): Group
    {
        return $this->course->groups()->findOrFail($id);
    }

    /** Learners' keys are compared in capitals. */
    private function key(?string $key): ?string
    {
        return blank($key) ? null : Str::upper(trim($key));
    }

    private function refuseUsedKey(?string $key, ?Group $group, string $field): void
    {
        if ($this->usedKey($key, $group)) {
            throw ValidationException::withMessages([$field => __('This key is used already in this course. Choose another.')]);
        }
    }

    /** Two groups with one key would make the group a learner lands in a matter of luck. */
    private function usedKey(?string $key, ?Group $group): bool
    {
        return $key !== null && ($key === $this->course->enrolment_key
            || $this->course->groups()->whereNotNull('enrolment_key')->when($group, fn ($query) => $query->whereKeyNot($group->id))
                ->get()->contains(fn (Group $other) => $other->enrolment_key === $key));
    }
}
