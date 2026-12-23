<?php

namespace App\Livewire\Courses;

use App\Courses\Enrolments;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\User;
use App\People\BulkMessage;
use App\People\Download;
use App\People\EnrolmentMethods;
use App\People\ParticipantQuery;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Flux\Flux;
use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

#[Title('Participants')]
class Participants extends Component
{
    use WithPagination;

    private const MAX_EMAILS = 200;

    private const PER_PAGE = 20;

    public const SHOW_ALL = 2000;

    public const STATES = ['active' => 'Active', 'suspended' => 'Suspended', 'not_current' => 'Not current'];

    /** Changing one of these starts the list again at page one. */
    private const FILTERS = ['search', 'show', 'status', 'method', 'group', 'inactive', 'match', 'first', 'last', 'everyone'];

    #[Locked]
    public Course $course;

    #[Url]
    public string $search = '';

    /** A course role. */
    #[Url]
    public string $show = '';

    #[Url]
    public string $status = '';

    #[Url]
    public string $method = '';

    /** A group id, or none for people without a group. */
    #[Url]
    public string $group = '';

    #[Url]
    public string $inactive = '';

    #[Url(except: 'all')]
    public string $match = 'all';

    #[Url]
    public string $first = '';

    #[Url]
    public string $last = '';

    #[Url(except: 'name')]
    public string $sort = 'name';

    #[Url(except: 'asc')]
    public string $direction = 'asc';

    #[Url(except: false)]
    public bool $everyone = false;

    /** @var list<int|string> enrolment ids */
    public array $selected = [];

    // The "Enrol users" dialog.
    public string $emails = '';

    public string $role = 'student';

    public string $person = '';

    /** @var list<int> */
    #[Locked]
    public array $picked = [];

    public string $startsFrom = 'now';

    public ?int $duration = null;

    public string $durationUnit = 'days';

    /** @var array{added: list<string>, already: list<string>, unknown: list<string>}|null */
    #[Locked]
    public ?array $result = null;

    // The dialog of one enrolment, also used to edit the selected ones.
    #[Locked]
    public ?int $openId = null;

    /** Empty, for the selected ones, keeps the status each has. */
    public string $newStatus = 'active';

    public string $starts = '';

    public string $ends = '';

    /** For the selected ones: without a tick each keeps its own date. */
    public bool $changeStarts = false;

    public bool $changeEnds = false;

    /** @var list<int|string> */
    public array $memberOf = [];

    public string $message = '';

    public function mount(Course $course): void
    {
        $this->authorize('seeParticipants', $course);

        $this->course = $course;
    }

    public function updated(string $property): void
    {
        if (in_array($property, self::FILTERS, true)) {
            $this->resetPage();
            $this->selected = [];
        }
    }

    public function sortBy(string $column): void
    {
        abort_unless(in_array($column, $this->sortable(), true), 422);

        $this->direction = $this->sort === $column && $this->direction === 'asc' ? 'desc' : 'asc';
        $this->sort = $column;
        $this->resetPage();
    }

    public function clearFilters(): void
    {
        $this->reset(self::FILTERS);
        $this->resetPage();
    }

    /** Enrol people by their exact email addresses. */
    public function add(): void
    {
        $role = $this->enrolRole(['emails' => ['required', 'string', 'max:20000']]);

        $emails = Str::of($this->emails)->lower()->split('/[\s,;]+/u')->filter()->unique()->values();

        if ($emails->count() > self::MAX_EMAILS) {
            throw ValidationException::withMessages(['emails' => __('Add up to :max addresses at a time.', ['max' => self::MAX_EMAILS])]);
        }

        $people = User::query()->whereIn('email', $emails)->whereNull('suspended_at')->whereNull('erased_at')->sureOfAddress()->get()->keyBy('email');
        $this->result = ['added' => [], 'already' => [], 'unknown' => []];

        foreach ($emails as $email) {
            $outcome = match (true) {
                ! $people->has($email) => 'unknown',
                Enrolments::add($this->course, $people[$email], $role, $this->enrolDates()) => 'added',
                default => 'already',
            };
            $this->result[$outcome][] = $email;
        }

        // Leave the addresses that need fixing in the box.
        $this->emails = implode("\n", $this->result['unknown']);
    }

    /** Put someone found by the search on the list to enrol. */
    public function pick(int $userId): void
    {
        $this->authorizeEnrolling();

        $this->picked = array_values(array_unique([...$this->picked, $this->candidates()->findOrFail($userId)->id]));
        $this->person = '';
    }

    public function unpick(int $userId): void
    {
        $this->picked = array_values(array_diff($this->picked, [$userId]));
    }

    public function enrolPicked(): void
    {
        $role = $this->enrolRole();

        if ($this->picked === []) {
            throw ValidationException::withMessages(['person' => __('Choose at least one person.')]);
        }

        $added = $this->candidates()->findMany($this->picked)
            ->filter(fn (User $user) => Enrolments::add($this->course, $user, $role, $this->enrolDates()))->count();

        $this->reset('picked', 'person', 'startsFrom', 'duration', 'durationUnit');

        Flux::modal('enrol')->close();
        Flux::toast(variant: 'success', text: trans_choice('{1}1 person enrolled.|[0,*]:count people enrolled.', $added));
    }

    public function changeRole(int $enrolmentId, string $role): void
    {
        $enrolment = $this->enrolment($enrolmentId);
        $role = CourseRole::tryFrom($role) ?? abort(422);

        $this->authorize('update', [$enrolment, $role]);

        Enrolments::changeRole($enrolment, $role);

        Flux::toast(variant: 'success', text: __('Role changed.'));
    }

    public function end(int $enrolmentId): void
    {
        $enrolment = $this->enrolment($enrolmentId);

        $this->authorize('end', $enrolment);
        $this->refuseCohort($enrolment);

        Enrolments::end($enrolment);
        $this->selected = array_values(array_diff($this->selected, [$enrolmentId]));

        Flux::modal('enrolment-remove')->close();
        Flux::modal('enrolment')->close();
        Flux::toast(text: __(':name was removed. Their work and marks are kept.', ['name' => $enrolment->user->name]));
    }

    public function openEnrolment(int $enrolmentId): void
    {
        $enrolment = $this->enrolment($enrolmentId);
        $this->authorize('update', [$enrolment, $enrolment->role]);

        $this->openId = $enrolment->id;
        $this->newStatus = $enrolment->status;
        $this->starts = (string) LocalTime::forInput($enrolment->starts_at);
        $this->ends = (string) LocalTime::forInput($enrolment->ends_at);
        $this->resetValidation();

        Flux::modal('enrolment')->show();
    }

    public function saveEnrolment(): void
    {
        $enrolment = $this->enrolment((int) $this->openId);
        $this->authorize('update', [$enrolment, $enrolment->role]);
        $this->refuseCohort($enrolment);

        Enrolments::edit($enrolment, ...$this->enrolmentValues());

        Flux::modal('enrolment')->close();
        Flux::toast(variant: 'success', text: __('Enrolment saved.'));
    }

    public function openGroups(int $enrolmentId): void
    {
        $this->authorize('manageGroups', $this->course);

        $enrolment = $this->enrolment($enrolmentId);
        $this->openId = $enrolment->id;
        $this->memberOf = Groups::of($enrolment->user, $this->course)->modelKeys();

        Flux::modal('groups')->show();
    }

    public function saveGroups(): void
    {
        $this->authorize('manageGroups', $this->course);

        $user = $this->enrolment((int) $this->openId)->user;
        $wanted = array_map(intval(...), $this->memberOf);

        foreach ($this->course->groups()->get() as $group) {
            in_array($group->id, $wanted, true) ? Groups::add($group, [$user->id]) : Groups::remove($group, [$user->id]);
        }

        Flux::modal('groups')->close();
        Flux::toast(variant: 'success', text: __('Groups saved.'));
    }

    public function selectPage(bool $on): void
    {
        $this->authorize('viewParticipants', $this->course);

        $this->selected = $on ? $this->page()->getCollection()->modelKeys() : [];
    }

    public function selectEveryone(): void
    {
        $this->authorize('viewParticipants', $this->course);

        $this->selected = $this->query()->pluck('id')->all();
    }

    /** The "With selected users" menu. */
    public function withSelected(string $action): ?StreamedResponse
    {
        $this->authorize('viewParticipants', $this->course);

        if ($this->chosen()->doesntExist()) {
            Flux::toast(variant: 'danger', text: __('Select at least one person first.'));

            return null;
        }

        if (isset(Download::FORMATS[$action])) {
            return $this->download($action);
        }

        abort_unless(in_array($action, ['message', 'edit', 'remove'], true), 422);

        if ($action === 'edit') {
            $this->authorize('update', $this->course);
            $this->reset('starts', 'ends', 'changeStarts', 'changeEnds');
            $this->newStatus = '';
        }

        $this->resetValidation();
        Flux::modal("selected-{$action}")->show();

        return null;
    }

    public function sendMessage(): void
    {
        $this->authorize('viewParticipants', $this->course);
        $this->validate(['message' => BulkMessage::RULES]);

        BulkMessage::send($this->course, $this->chosen()->pluck('user_id')->all(), $this->message);

        $this->reset('message', 'selected');
    }

    public function saveSelected(): void
    {
        $this->authorize('update', $this->course);

        if ($this->newStatus === '' && ! $this->changeStarts && ! $this->changeEnds) {
            throw ValidationException::withMessages(['newStatus' => __('Choose at least one thing to change.')]);
        }

        $this->starts = $this->changeStarts ? $this->starts : '';
        $this->ends = $this->changeEnds ? $this->ends : '';
        [$status, $starts, $ends] = $this->enrolmentValues(['']);

        $values = fn (Enrolment $enrolment) => [
            $status ?: $enrolment->status,
            $this->changeStarts ? $starts : $enrolment->starts_at,
            $this->changeEnds ? $ends : $enrolment->ends_at,
        ];

        // One new date can clash with the other date somebody already has.
        if ($this->chosen()->get()->contains(fn (Enrolment $enrolment) => self::endsBeforeStart(...array_slice($values($enrolment), 1)))) {
            throw ValidationException::withMessages([$this->changeEnds ? 'ends' : 'starts' => __('Some of these people would then end before they start. Change both dates.')]);
        }

        $this->eachSelected(fn (Enrolment $enrolment) => Gate::allows('update', [$enrolment, $enrolment->role]),
            fn (Enrolment $enrolment) => Enrolments::edit($enrolment, ...$values($enrolment)), __('Enrolments saved: :done.'));

        Flux::modal('selected-edit')->close();
    }

    public function removeSelected(): void
    {
        $this->eachSelected(fn (Enrolment $enrolment) => Gate::allows('end', $enrolment),
            fn (Enrolment $enrolment) => Enrolments::end($enrolment), __('People removed: :done. Their work and marks are kept.'));

        Flux::modal('selected-remove')->close();
    }

    public function render(): View
    {
        $this->authorize('seeParticipants', $this->course);

        $staff = Gate::allows('viewParticipants', $this->course);
        $canEdit = Gate::allows('update', $this->course);
        $enrolments = $this->page();

        // The policy reads the course of each row: hand it over instead of loading it again.
        $enrolments->each(fn (Enrolment $enrolment) => $enrolment->setRelation('course', $this->course));

        return view('livewire.courses.participants', [
            'enrolments' => $enrolments,
            'staff' => $staff,
            'canEdit' => $canEdit,
            'addableRoles' => array_filter(CourseRole::cases(), fn ($role) => Gate::allows('create', [Enrolment::class, $this->course, $role])),
            'courseGroups' => Groups::courseChoices(Auth::user(), $this->course),
            'filtered' => $this->filters() !== [] || $this->first !== '' || $this->last !== '',
            'people' => $canEdit && Str::length(trim($this->person)) >= 2 ? $this->found() : collect(),
            'pickedPeople' => $canEdit && $this->picked ? User::findMany($this->picked, ['id', 'name', 'email']) : collect(),
            'open' => $canEdit && $this->openId
                ? $this->course->enrolments()->whereNull('ended_at')->with('user', 'enrolledBy', 'enrolmentMethod')->find($this->openId) : null,
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }

    /** @return array<string, string> the filters in use, under the names ParticipantQuery knows */
    private function filters(): array
    {
        $staff = Gate::allows('viewParticipants', $this->course);

        return array_filter([
            'search' => trim($this->search),
            'role' => CourseRole::tryFrom($this->show)?->value ?? '',
            ...($staff ? [
                'status' => in_array($this->status, ['active', 'suspended', 'not_current'], true) ? $this->status : '',
                'method' => isset(EnrolmentMethods::TYPES[$this->method]) ? $this->method : '',
                'group' => $this->group === 'none' || ctype_digit($this->group) ? $this->group : '',
                'inactive' => in_array((int) $this->inactive, ParticipantQuery::PERIODS, true) ? $this->inactive : '',
            ] : []),
        ], fn (string $value) => $value !== '');
    }

    /** @return Builder<Enrolment> */
    private function query(): Builder
    {
        $staff = Gate::allows('viewParticipants', $this->course);

        $query = ParticipantQuery::for($this->course, $this->filters(), $this->match, $this->first, $this->last, seesDetails: $staff)
            // Classmates see who is in the course now, not who was suspended.
            ->when(! $staff, fn (Builder $query) => $query->active());

        return Groups::limitCourse($query, Auth::user(), $this->course);
    }

    private function page(): LengthAwarePaginator
    {
        $column = in_array($this->sort, $this->sortable(), true) ? $this->sort : 'name';
        $direction = $this->direction === 'desc' ? 'desc' : 'asc';

        return $this->query()
            ->with(['user.groups' => fn ($groups) => $groups->where('course_id', $this->course->id)])
            ->when($column === 'last_accessed_at', fn (Builder $query) => $query
                ->orderByRaw('last_accessed_at is null '.($direction === 'asc' ? 'desc' : 'asc'))->orderBy($column, $direction))
            ->when($column !== 'last_accessed_at', fn (Builder $query) => $query
                ->orderBy(User::select($column)->whereColumn('users.id', 'enrolments.user_id'), $direction))
            ->orderBy('id')
            ->paginate($this->everyone ? self::SHOW_ALL : self::PER_PAGE);
    }

    /** @return list<string> an order tells as much as the column itself, so classmates sort by name only */
    private function sortable(): array
    {
        return Gate::allows('viewParticipants', $this->course) ? ['name', 'email', 'last_accessed_at'] : ['name'];
    }

    private function enrolment(int $id): Enrolment
    {
        return $this->course->enrolments()->whereNull('ended_at')->findOrFail($id)->setRelation('course', $this->course);
    }

    /**
     * The ticked rows, looked up through the list this person may see, so ids from elsewhere fall away.
     *
     * @return Builder<Enrolment>
     */
    private function chosen(): Builder
    {
        return $this->query()->whereIntegerInRaw('id', $this->selected);
    }

    private function eachSelected(callable $allowed, callable $do, string $text): void
    {
        $this->authorize('update', $this->course);

        $rows = $this->chosen()->with('user')->get()->each->setRelation('course', $this->course);
        // People of a cohort come and go with the cohort.
        [$mine, $skipped] = $rows->partition(fn (Enrolment $enrolment) => $enrolment->method !== 'cohort' && $allowed($enrolment));

        DB::transaction(fn () => $mine->each($do));

        $this->selected = [];
        Flux::toast(
            variant: $skipped->isEmpty() ? 'success' : 'warning',
            text: strtr($text, [':done' => $mine->count()])
                .($skipped->isEmpty() ? '' : ' '.__('Skipped because you may not change them: :names.', ['names' => $skipped->pluck('user.name')->join(', ')])),
        );
    }

    /** People of a cohort come and go with the cohort, so a change here would be undone within a minute. */
    private function refuseCohort(Enrolment $enrolment): void
    {
        abort_if($enrolment->method === 'cohort', 422);
    }

    /**
     * @param  list<string>  $also  other values the status may have
     * @return array{string, ?CarbonInterface, ?CarbonInterface}
     */
    private function enrolmentValues(array $also = []): array
    {
        $this->validate([
            'newStatus' => [$also ? 'present' : 'required', Rule::in(['active', 'suspended', ...$also])],
            'starts' => ['nullable', 'date'],
            'ends' => ['nullable', 'date'],
        ], attributes: ['newStatus' => __('status'), 'starts' => __('start'), 'ends' => __('end')]);

        [$starts, $ends] = [LocalTime::toUtc($this->starts ?: null), LocalTime::toUtc($this->ends ?: null)];

        if (self::endsBeforeStart($starts, $ends)) {
            throw ValidationException::withMessages(['ends' => __('The end must be after the start.')]);
        }

        return [$this->newStatus, $starts, $ends];
    }

    private static function endsBeforeStart(?CarbonInterface $starts, ?CarbonInterface $ends): bool
    {
        return $starts && $ends && $ends->lessThanOrEqualTo($starts);
    }

    private function authorizeEnrolling(): void
    {
        $this->authorize('create', [Enrolment::class, $this->course, CourseRole::Student]);
    }

    /** @param  array<string, list<mixed>>  $rules */
    private function enrolRole(array $rules = []): CourseRole
    {
        $this->authorize('viewParticipants', $this->course);

        $this->validate([
            'role' => ['required', Rule::enum(CourseRole::class)],
            'startsFrom' => [Rule::in(['now', 'today', 'course'])],
            'duration' => ['nullable', 'integer', 'min:1', 'max:3650'],
            'durationUnit' => [Rule::in(['days', 'weeks'])],
            ...$rules,
        ], attributes: ['emails' => __('email addresses')]);

        $role = CourseRole::from($this->role);
        $this->authorize('create', [Enrolment::class, $this->course, $role]);

        return $role;
    }

    /** @return array{starts_at: ?CarbonInterface, ends_at: ?CarbonInterface} */
    private function enrolDates(): array
    {
        $starts = match ($this->startsFrom) {
            'today' => LocalTime::toUtc(Str::before(LocalTime::forInput(now()), 'T')),
            'course' => $this->course->starts_at,
            default => null,
        };

        return [
            'starts_at' => $starts,
            'ends_at' => $this->duration ? ($starts ?? now())->addDays($this->duration * ($this->durationUnit === 'weeks' ? 7 : 1)) : null,
        ];
    }

    /** @return Builder<User> people with a working account who are not in the course */
    private function candidates(): Builder
    {
        return User::query()->whereNull('suspended_at')->whereNull('erased_at')->sureOfAddress()
            ->whereNotIn('id', $this->course->enrolments()->whereNull('ended_at')->select('user_id'));
    }

    /** @return Collection<int, User> */
    private function found(): Collection
    {
        $query = $this->candidates()->whereNotIn('id', $this->picked);

        // Every word must match, in any order.
        foreach (preg_split('/\s+/u', Str::limit(trim($this->person), 100, ''), -1, PREG_SPLIT_NO_EMPTY) as $word) {
            $like = '%'.addcslashes($word, '%_\\').'%';
            $query->where(fn (Builder $either) => $either
                ->whereRaw('lower(name) like ? escape ?', [Str::lower($like), '\\'])->orWhereRaw('lower(email) like ? escape ?', [Str::lower($like), '\\']));
        }

        return $query->orderBy('name')->limit(20)->get(['id', 'name', 'email']);
    }

    private function download(string $format): StreamedResponse
    {
        Download::start('participants.downloaded', $this->course, $this->course);

        $rows = $this->chosen()->with(['user.groups' => fn ($groups) => $groups->where('course_id', $this->course->id)])
            ->orderBy(User::select('name')->whereColumn('users.id', 'enrolments.user_id'))->get()
            ->map(fn (Enrolment $enrolment) => [
                $enrolment->user->name,
                $enrolment->user->email,
                $enrolment->role->label(),
                $enrolment->user->groups->map(fn (Group $group) => $group->name)->join(', '),
                LocalTime::display($enrolment->last_accessed_at) ?? __('Never'),
                __(self::STATES[$enrolment->state()]),
            ]);

        return Download::table($format, $this->course->code.' participants', [
            __('Name'), __('Email'), __('Role'), __('Groups'), __('Last access to course'), __('Status'),
        ], $rows);
    }
}
