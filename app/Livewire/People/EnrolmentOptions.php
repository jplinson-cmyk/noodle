<?php

namespace App\Livewire\People;

use App\Enums\CourseRole;
use App\Models\Cohort;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\EnrolmentMethod;
use App\Models\Group;
use App\People\EnrolmentMethods;
use App\Settings\Settings;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** The ways into a course: switch them on and off, order them and change their settings. */
#[Title('Enrolment methods')]
class EnrolmentOptions extends Component
{
    #[Locked]
    public Course $course;

    /** The method in the form; null while adding a cohort. */
    #[Locked]
    public ?int $openId = null;

    /** self, guest or cohort */
    #[Locked]
    public string $type = '';

    public ?string $name = '';

    public bool $enabled = true;

    // Self enrolment.
    public bool $allowNew = false;

    public ?string $key = '';

    public bool $keyless = false;

    public bool $groupKeys = false;

    public ?int $durationDays = null;

    public string $notify = 'no';

    public ?int $notifyDays = 1;

    public ?string $opens = '';

    public ?string $closes = '';

    public ?int $maxPeople = 0;

    public bool $welcome = true;

    public ?string $welcomeText = '';

    // Guest access.
    public ?string $password = '';

    // Cohort sync.
    public ?int $cohortId = null;

    public string $role = 'student';

    public ?int $groupId = null;

    public function mount(Course $course): void
    {
        $this->authorize('update', $course);

        $this->course = $course;
    }

    public function flip(int $methodId): void
    {
        $method = $this->method($methodId);
        $this->authorize('changeMethod', [Enrolment::class, $method]);

        EnrolmentMethods::enable($method, ! $method->enabled);
        $method->type === 'cohort' && EnrolmentMethods::syncCohorts($method);

        Flux::toast(text: $method->enabled ? __('Method switched on.') : __('Method switched off. Its people stay listed, but cannot open the course.'));
    }

    public function move(int $methodId, int $step): void
    {
        EnrolmentMethods::move($this->method($methodId), $step);
    }

    public function open(int $methodId): void
    {
        $method = $this->method($methodId);
        abort_if($method->type === 'manual', 422);

        $this->reset(array_keys($this->except('course')));
        $this->resetValidation();
        $this->openId = $method->id;
        $this->type = $method->type;
        $this->name = $method->name;
        $this->enabled = $method->enabled;

        if ($method->type === 'self') {
            $settings = EnrolmentMethods::selfSettings($this->course);
            $this->allowNew = $this->course->self_enrolment;
            $this->key = $this->course->enrolment_key;
            $this->keyless = $settings['keyless'];
            $this->groupKeys = $settings['group_keys'];
            $this->durationDays = $settings['duration_days'];
            $this->notify = $settings['notify'];
            $this->notifyDays = $settings['notify_days'];
            $this->opens = LocalTime::forInput($settings['opens_at'] ? Date::parse($settings['opens_at'], 'UTC') : null);
            $this->closes = LocalTime::forInput($settings['closes_at'] ? Date::parse($settings['closes_at'], 'UTC') : null);
            $this->maxPeople = $settings['max_people'];
            $this->welcome = $settings['welcome'];
            $this->welcomeText = $settings['welcome_text'];
        } elseif ($method->type === 'guest') {
            $this->password = $method->settings['password'] ?? null;
        } else {
            $this->cohortId = $method->settings['cohort_id'];
            $this->role = $method->settings['role'];
            $this->groupId = $method->settings['group_id'];
        }

        Flux::modal('method')->show();
    }

    public function addCohort(): void
    {
        $this->authorize('update', $this->course);

        $this->reset(array_keys($this->except('course')));
        $this->resetValidation();
        $this->type = 'cohort';

        Flux::modal('method')->show();
    }

    public function save(): void
    {
        $this->authorize('update', $this->course);
        $this->validate(['name' => ['nullable', 'string', 'max:150']]);
        $name = trim((string) $this->name) ?: null;

        match ($this->type) {
            'self' => $this->saveSelf($name),
            'guest' => $this->saveGuest($name),
            'cohort' => $this->saveCohort($name),
            default => abort(422),
        };

        $this->course->refresh();
        Flux::modal('method')->close();
        Flux::toast(variant: 'success', text: __('Enrolment method saved.'));
    }

    public function remove(int $methodId): void
    {
        $method = $this->method($methodId);
        abort_unless($method->type === 'cohort', 422);
        $this->authorize('changeMethod', [Enrolment::class, $method]);

        EnrolmentMethods::deleteCohort($method);

        Flux::toast(text: __('Method deleted. Its people left the course; their work and marks are kept.'));
    }

    public function render(): View
    {
        $this->authorize('update', $this->course);
        // The policy reads the course of each method: hand it over instead of loading it again.
        $methods = EnrolmentMethods::all($this->course)->each->setRelation('course', $this->course);

        return view('livewire.people.enrolment-options', [
            'methods' => $methods,
            'fixed' => $methods->reject(fn (EnrolmentMethod $method) => Auth::user()->can('changeMethod', [Enrolment::class, $method]))->modelKeys(),
            'counts' => $this->course->enrolments()->whereNull('ended_at')->toBase()
                ->selectRaw('method, method_id, count(*) as n')->groupBy('method', 'method_id')->get(),
            'guestsAllowed' => Settings::get('allow_guest_access'),
            'cohorts' => $this->cohorts()->orderBy('name')->get(['id', 'name']),
            'roles' => $this->roles(),
            'groups' => $this->course->groups()->get()->sortBy('name', SORT_NATURAL),
        ])->layoutData(['course' => $this->course]);
    }

    private function saveSelf(?string $name): void
    {
        $this->validate([
            'enabled' => ['boolean'],
            'allowNew' => ['boolean'],
            'keyless' => ['boolean'],
            'groupKeys' => ['boolean'],
            'key' => [Rule::requiredIf($this->allowNew && ! $this->keyless), 'nullable', 'string', 'min:6', 'max:100'],
            'durationDays' => ['nullable', 'integer', 'min:1', 'max:3650'],
            'notify' => [Rule::in(['no', 'teachers', 'both'])],
            'notifyDays' => ['required', 'integer', 'min:1', 'max:365'],
            'opens' => ['nullable', 'date'],
            'closes' => ['nullable', 'date'],
            'maxPeople' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'welcome' => ['boolean'],
            'welcomeText' => ['nullable', 'string', 'max:5000'],
        ], ['key.required' => __('Give a key, or choose that people may join without one.')], [
            'key' => __('enrolment key'), 'durationDays' => __('enrolment duration'), 'notifyDays' => __('notification threshold'),
            'opens' => __('start date'), 'closes' => __('end date'), 'maxPeople' => __('maximum number of people'), 'welcomeText' => __('welcome message'),
        ]);

        [$opens, $closes] = [LocalTime::toUtc($this->opens ?: null), LocalTime::toUtc($this->closes ?: null)];

        if ($opens && $closes && $closes->lessThanOrEqualTo($opens)) {
            throw ValidationException::withMessages(['closes' => __('The end must be after the start.')]);
        }

        $key = blank($this->key) ? null : Str::upper(trim($this->key));

        if ($key !== null && $this->course->groups()->whereNotNull('enrolment_key')->get()->contains(fn (Group $group) => $group->enrolment_key === $key)) {
            throw ValidationException::withMessages(['key' => __('A group uses this key already. Choose another.')]);
        }

        $method = $this->method((int) $this->openId);

        if ($this->enabled !== $method->enabled) {
            $this->authorize('changeMethod', [Enrolment::class, $method]);
        }

        EnrolmentMethods::save($method, $name, $this->enabled, [
            'keyless' => $this->keyless,
            'group_keys' => $this->groupKeys,
            'duration_days' => $this->durationDays,
            'notify' => $this->notify,
            'notify_days' => $this->notifyDays,
            'opens_at' => $opens?->toDateTimeString(),
            'closes_at' => $closes?->toDateTimeString(),
            'max_people' => (int) $this->maxPeople,
            'welcome' => $this->welcome,
            'welcome_text' => $this->welcomeText ?: null,
        ], ['self_enrolment' => $this->enabled && $this->allowNew, 'enrolment_key' => $key]);
    }

    private function saveGuest(?string $name): void
    {
        $this->validate(['enabled' => ['boolean'], 'password' => ['nullable', 'string', 'min:4', 'max:100']]);

        EnrolmentMethods::save($this->method((int) $this->openId), $name, $this->enabled, ['password' => trim((string) $this->password) ?: null]);
    }

    private function saveCohort(?string $name): void
    {
        $this->validate([
            'enabled' => ['boolean'],
            'cohortId' => ['required', Rule::in($this->cohorts()->pluck('id'))],
            'role' => ['required', Rule::in(array_column($this->roles(), 'value'))],
            'groupId' => ['nullable', Rule::exists('groups', 'id')->where('course_id', $this->course->id)],
        ], attributes: ['cohortId' => __('cohort'), 'groupId' => __('group')]);

        $settings = ['cohort_id' => $this->cohortId, 'role' => $this->role, 'group_id' => $this->groupId];

        if ($this->openId === null) {
            $this->openId = EnrolmentMethods::addCohort($this->course, $name, $settings)->id;

            return;
        }

        $method = $this->method($this->openId);
        $this->authorize('changeMethod', [Enrolment::class, $method]);
        EnrolmentMethods::save($method, $name, $this->enabled, $settings);
        EnrolmentMethods::syncCohorts($method);
    }

    private function method(int $id): EnrolmentMethod
    {
        $this->authorize('update', $this->course);

        return $this->course->enrolmentMethods()->findOrFail($id);
    }

    /** Teachers only learn about cohorts that are visible to them. */
    private function cohorts(): Builder
    {
        return Cohort::query()->when(! Auth::user()->managesSite(), fn ($query) => $query->where('visible', true));
    }

    /** @return list<CourseRole> the roles this person may give out */
    private function roles(): array
    {
        return array_values(array_filter(CourseRole::cases(), fn (CourseRole $role) => Auth::user()->can('create', [Enrolment::class, $this->course, $role])));
    }
}
