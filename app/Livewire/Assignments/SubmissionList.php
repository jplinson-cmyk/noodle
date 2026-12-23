<?php

namespace App\Livewire\Assignments;

use App\Assignments\AdvancedGrading;
use App\Assignments\QuickGrading;
use App\Assignments\Roster;
use App\Assignments\Row;
use App\Assignments\Submissions;
use App\Assignments\WorkflowState;
use App\Assignments\Worksheet;
use App\Enums\SubmissionStatus;
use App\Grades\GradeBook;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\Assignment;
use App\Models\File;
use App\Models\GradeItem;
use App\Models\Submission;
use App\People\Download;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Computed;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Every student in the course with the state of their work. */
class SubmissionList extends Component
{
    use PicksGroup, WithFileUploads, WithPagination;

    private const SORTS = ['name', 'status', 'received', 'modified', 'grade'];

    private const PER_PAGE = ['10', '20', '50', '100', 'all'];

    #[Locked]
    public Activity $activity;

    #[Url(except: 'all')]
    public string $show = 'all';

    /** Only work of this marker: a user id, 'none', or empty for everyone. */
    #[Url]
    public string $allocated = '';

    #[Url(except: true)]
    public bool $pictures = true;

    /** Off: also students who left the course or are suspended in it. */
    #[Url(except: true)]
    public bool $active = true;

    #[Url]
    public string $first = '';

    #[Url]
    public string $last = '';

    #[Url(except: 'name')]
    public string $sort = 'name';

    #[Url(except: 'asc')]
    public string $direction = 'asc';

    #[Url(except: '10')]
    public string $perPage = '10';

    /** @var list<string> row keys */
    public array $selected = [];

    /** What to do with the selected rows: lock, unlock, extend, draft, state:released, marker:12. */
    public string $bulk = '';

    /** Row keys in the extension dialog. */
    #[Locked]
    public array $extending = [];

    public string $until = '';

    #[Url(except: false)]
    public bool $quick = false;

    /** Quick grading: points, feedback and the fingerprint from when the row was read, by row key. */
    public array $marks = [];

    public ?TemporaryUploadedFile $worksheet = null;

    public function mount(): void
    {
        abort_if($this->activity->type !== 'assignment' || $this->activity->course === null, 404);
        $this->authorize('view', $this->activity);
        $this->authorize('viewGradebook', $this->activity->course);
    }

    /** Runs on every later request, so staff who leave the course lose the list at once. */
    public function hydrate(): void
    {
        abort_if($this->activity->trashed(), 404);
        $this->authorize('viewGradebook', $this->activity->course);
    }

    /** @return array<string, string> */
    public static function filters(Assignment $assignment): array
    {
        return array_filter([
            'all' => __('Everyone'),
            'not_submitted' => __('Not submitted'),
            'draft' => __('Draft (not submitted)'),
            'submitted' => __('Submitted'),
            'to_mark' => __('Needs grading'),
            'mine' => $assignment->allocation ? __('Needs grading by me') : null,
            'extended' => $assignment->hidesNames() ? null : __('Has an extension'),
            'returned' => __('Returned'),
            'marked' => __('Graded'),
        ]);
    }

    public static function matches(Row $row, string $filter): bool
    {
        return match ($filter) {
            'draft', 'to_mark', 'returned', 'marked' => $row->status() === $filter,
            'mine' => $row->status() === 'to_mark' && $row->current->marker_id === auth()->id(),
            'submitted' => $row->sent !== null,
            // Someone who has to write a new version did hand in before.
            'not_submitted' => $row->sent === null,
            'extended' => $row->current?->extended_until !== null,
            default => true,
        };
    }

    public function updated(string $property): void
    {
        if (in_array($property, ['show', 'allocated', 'active', 'first', 'last', 'perPage', 'group'], true)) {
            $this->resetPage();
        }

        if (in_array($property, ['group', 'quick'], true)) {
            $this->reset('marks');
        }
    }

    /** What is not on the page any more must not be changed by "Go". */
    public function updatedPaginators(): void
    {
        $this->reset('selected');
    }

    public function sortBy(string $column): void
    {
        abort_unless(in_array($column, self::SORTS, true), 422);

        $this->direction = $this->sort === $column && $this->direction === 'asc' ? 'desc' : 'asc';
        $this->sort = $column;
        $this->resetPage();
    }

    public function selectPage(bool $on): void
    {
        $this->selected = $on ? $this->page()->getCollection()->map(fn (Row $row) => $row->key)->values()->all() : [];
    }

    public function applyToSelected(): void
    {
        $this->resetErrorBag();
        $rows = $this->rows->filter(fn (Row $row) => in_array($row->key, $this->selected, true) && ! $row->student->is(auth()->user()));

        if ($rows->isEmpty() || $this->bulk === '') {
            throw ValidationException::withMessages(['bulk' => $this->bulk === '' ? __('Choose what to do.') : __('Select at least one student.')]);
        }

        if ($this->bulk === 'extend') {
            $this->openExtension($rows);

            return;
        }

        $this->apply($this->bulk, $rows);
        $this->reset('selected', 'bulk');
    }

    /** The menu of one row. */
    public function change(string $key, string $action): void
    {
        $this->apply($action, collect([$key => $this->row($key)]));
    }

    /** Lock or unlock for everyone in the chosen group, whatever the table shows. */
    public function changeAll(string $action): void
    {
        abort_unless(in_array($action, ['lock', 'unlock'], true), 404);

        $this->apply($action, $this->rows->reject(fn (Row $row) => $row->student->is(auth()->user())));
    }

    public function editExtension(string $key): void
    {
        $this->openExtension(collect([$key => $this->row($key)]));
    }

    public function saveExtension(): void
    {
        abort_if($this->extending === [], 404);
        $rows = collect($this->extending)->map(fn (string $key) => $this->row($key));
        $rows->each(fn (Row $row) => $this->authorizeExtending($row));
        $this->validate(['until' => ['nullable', 'date']]);

        $until = LocalTime::toUtc($this->until);

        foreach ($rows as $row) {
            $normal = $row->dates->due ?? $row->dates->closes;

            if ($until && $normal && $until->lessThanOrEqualTo($normal)) {
                throw ValidationException::withMessages(['until' => __('Choose a time after the normal deadline.')]);
            }
        }

        DB::transaction(fn () => $rows->each(fn (Row $row) => Submissions::extend($this->activity, $row->student, $until)));

        $this->reset('extending', 'selected', 'bulk');
        unset($this->rows);
        Flux::modal('extension')->close();
        Flux::toast(variant: 'success', text: $until ? __('Extension saved.') : __('Extension removed.'));
    }

    /** The whole assignment at once. With the marking workflow, each student's state does this instead. */
    public function release(): void
    {
        $this->authorize('update', $this->item);
        abort_if($this->activity->assignment->workflow || $this->activity->assignment->hidesNames(), 403);

        GradeBook::updateItem($this->item, ['is_visible' => true]);
        Submissions::reopenFailed($this->activity);
        unset($this->item, $this->rows);

        Flux::modal('release')->close();
        Flux::toast(variant: 'success', text: __('Marks released.'));
    }

    public function revealNames(): void
    {
        $this->authorize('update', $this->activity);
        abort_unless($this->activity->assignment->hidesNames(), 404);

        Submissions::revealNames($this->activity, auth()->user());

        // Rows were numbers and are user ids from now on.
        $this->reset('selected', 'marks', 'extending');
        unset($this->rows);
        Flux::modal('reveal')->close();
        Flux::toast(variant: 'success', text: __('Names are visible now.'));
    }

    public function saveQuick(): void
    {
        abort_if(! $this->quick || $this->quickIsOff(), 403);
        $this->resetErrorBag();

        $result = QuickGrading::save($this->activity, auth()->user(), $this->rows, array_filter($this->marks, 'is_array'));
        $failed = array_intersect_key($this->marks, $result['errors']);

        unset($this->rows);
        $this->reset('marks');
        $this->report($result['saved'], $result['errors'], 'marks');

        // Refused rows keep what was typed, but count as read now, so saving again works.
        foreach ($failed as $key => $cells) {
            $this->marks[$key] = ['print' => $this->rows->get($key)?->fingerprint()] + $cells;
        }
    }

    public function downloadWorksheet(): StreamedResponse
    {
        abort_unless($this->activity->assignment->offline_worksheet, 404);
        Download::start('worksheet.downloaded', $this->activity, $this->activity->course);

        return Worksheet::download($this->activity, $this->rows);
    }

    public function importWorksheet(): void
    {
        abort_if(! $this->activity->assignment->offline_worksheet || $this->quickIsOff(), 404);
        $this->validate(['worksheet' => ['required', 'file', 'extensions:csv,txt', 'max:2048']]);

        $result = QuickGrading::save($this->activity, auth()->user(), $this->rows, Worksheet::read($this->worksheet));
        $names = $this->rows->map(fn (Row $row) => $row->name);

        $this->reset('worksheet', 'marks');
        unset($this->rows);
        $this->report($result['saved'], []);

        if ($result['errors']) {
            throw ValidationException::withMessages(['worksheet' => collect($result['errors'])->take(20)
                ->map(fn (string $error, $key) => ($names->get($key) ?? $key).': '.$error)->values()->all()]);
        }

        Flux::modal('worksheet')->close();
    }

    /** @return Collection<string, Row> everyone in the chosen group */
    #[Computed]
    public function rows(): Collection
    {
        return Roster::for($this->activity, auth()->user(), $this->chosenGroup($this->activity), $this->active);
    }

    #[Computed]
    public function item(): GradeItem
    {
        return GradeBook::itemFor($this->activity);
    }

    public function render(): View
    {
        $assignment = $this->activity->assignment;
        $page = $this->page();
        $sent = $page->getCollection()->map(fn (Row $row) => $row->sent?->id)->filter();
        $marked = $assignment->feedback_files ? $page->getCollection()->map(fn (Row $row) => $row->work()?->id)->filter() : collect();
        $others = $this->rows->reject(fn (Row $row) => $row->student->is(auth()->user()));
        $toMark = $this->rows->filter(fn (Row $row) => $row->status() === 'to_mark');
        $teaches = auth()->user()->can('update', $this->activity);

        if ($this->quick && ! $this->quickIsOff()) {
            $page->getCollection()->each(fn (Row $row) => $this->marks[$row->key] ??= [
                'points' => $row->points() === null ? '' : (string) $row->points(), 'feedback' => $row->feedback(), 'print' => $row->fingerprint(),
            ]);
        }

        return view('livewire.assignments.submission-list', [
            'assignment' => $assignment,
            'page' => $page,
            'works' => Submission::query()->whereKey($sent)->with('files')->withCount('comments')->get(['id', 'body'])->keyBy('id'),
            'feedbackFiles' => File::query()->where('attachable_type', (new Submission)->getMorphClass())->whereIn('attachable_id', $marked)
                ->where('collection', 'feedback')->orderBy('id')->get()->groupBy('attachable_id'),
            'markers' => Submissions::markers($this->activity)->keyBy('id'),
            'teaches' => $teaches,
            'states' => $assignment->workflow ? WorkflowState::choices($teaches) : [],
            'toMark' => $toMark->count(),
            // The student who waits longest, otherwise the first one.
            'next' => $toMark->intersectByKeys($others)->sortBy(fn (Row $row) => [$row->sent->submitted_at, $row->sent->id])->keys()->first() ?? $others->keys()->first(),
            'waiting' => $this->item->is_visible ? 0 : $this->item->grades()->whereNotNull('points')->count(),
            'quickOff' => $this->quickIsOff(),
            'downloadable' => $this->rows->contains(fn (Row $row) => $row->sent !== null),
            'extendingNames' => collect($this->extending)->map(fn (string $key) => $this->rows->get($key)?->name)->filter(),
        ])->title(__('Submissions: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true]);
    }

    /** @return LengthAwarePaginator<int, Row> */
    private function page(): LengthAwarePaginator
    {
        $hidden = $this->activity->assignment->hidesNames();
        $initial = fn (string $text) => Str::upper(Str::substr(trim($text), 0, 1));

        $marker = $this->activity->assignment->allocation ? $this->allocated : '';

        $rows = $this->rows->filter(fn (Row $row) => self::matches($row, $this->show)
            && ($marker === '' || (string) ($row->current?->marker_id ?? 'none') === $marker) && ($hidden
            || (($this->first === '' || $initial(Str::ascii($row->name)) === $this->first)
                && ($this->last === '' || $initial(Str::ascii(Str::afterLast(trim($row->name), ' '))) === $this->last))));

        if ($this->sort !== 'name' || $this->direction !== 'asc') {
            $rows = $rows->sortBy(fn (Row $row) => match ($this->sort) {
                'status' => array_search($row->status(), ['not_submitted', 'draft', 'to_mark', 'returned', 'marked'], true),
                'received' => $row->sent?->submitted_at?->getTimestamp() ?? 0,
                'modified' => $row->sent?->modified_at?->getTimestamp() ?? 0,
                'grade' => $row->points() ?? -1,
                default => $hidden ? (int) $row->key : Str::lower($row->name),
            }, descending: $this->direction === 'desc');
        }

        $size = in_array($this->perPage, self::PER_PAGE, true) && $this->perPage !== 'all' ? (int) $this->perPage : max(1, $rows->count());
        // Grading can empty the last page of a filtered list.
        $number = min($this->getPage(), max(1, (int) ceil($rows->count() / $size)));

        return new LengthAwarePaginator($rows->forPage($number, $size), $rows->count(), $size, $number);
    }

    private function row(string $key): Row
    {
        return $this->rows->get($key) ?? abort(404);
    }

    /** @param  Collection<string, Row>  $rows */
    private function apply(string $action, Collection $rows): void
    {
        [$action, $value] = explode(':', $action.':');
        $user = auth()->user();
        $marker = null;

        if (in_array($action, ['marker', 'state'], true)) {
            abort_unless($action === 'marker' ? $this->activity->assignment->allocation : $this->activity->assignment->workflow, 404);
        }

        if ($action === 'marker') {
            $this->authorize('update', $this->activity);
            $marker = $value === '0' ? null : Submissions::markers($this->activity)->find($value) ?? abort(404);
        }

        $states = WorkflowState::choices($user->can('update', $this->activity));
        $state = $action === 'state' ? WorkflowState::tryFrom($value) : null;
        abort_if($action === 'state' && ! in_array($state, $states, true), 403);

        $done = DB::transaction(function () use ($action, $rows, $user, $states, $state, $marker) {
            $done = 0;
            $teams = [];

            foreach ($rows as $row) {
                $work = $row->work()?->setRelation('user', $row->student) ?? Submissions::blank($this->activity, $row->student);
                $this->authorize('mark', $work);

                // Group work is one piece of work, so what happened to it counts for every member who was ticked.
                if ($work->group_id && isset($teams[$work->group_id])) {
                    $done += (int) $teams[$work->group_id];

                    continue;
                }

                // A state only somebody with more rights may set is also theirs to leave.
                $possible = ($action !== 'draft' || $this->canRevert($row)) && ($action !== 'state' || in_array($row->state(), $states, true));

                if ($work->group_id) {
                    $teams[$work->group_id] = $possible;
                }

                if (! $possible) {
                    continue;
                }

                match ($action) {
                    'lock', 'unlock' => Submissions::lock($this->activity, $row->student, $action === 'lock'),
                    'draft' => Submissions::revertToDraft($row->sent),
                    'marker' => Submissions::allocate(Submissions::currentOrNew($this->activity, $row->student), $marker),
                    'state' => Submissions::setState($row->work() ?? Submissions::currentOrNew($this->activity, $row->student), $state, $user),
                    default => abort(404),
                };
                $done++;
            }

            return $done;
        });

        unset($this->rows);
        $this->reset('marks');
        Flux::toast(variant: $done === $rows->count() ? 'success' : 'warning', text: $done === $rows->count()
            ? __('Changes saved.')
            : __('Changed :done of :count. The others could not be changed.', ['done' => $done, 'count' => $rows->count()]));
    }

    /** Only the newest version can go back, and only while the student has not started another one. */
    private function canRevert(Row $row): bool
    {
        return $row->sent !== null && $row->current->status !== SubmissionStatus::Draft;
    }

    /** @param  Collection<string, Row>  $rows */
    private function openExtension(Collection $rows): void
    {
        $rows->each(fn (Row $row) => $this->authorizeExtending($row));

        $this->extending = $rows->map(fn (Row $row) => $row->key)->values()->all();
        $dates = $rows->map(fn (Row $row) => (string) LocalTime::forInput($row->current?->extended_until))->unique();
        $this->until = $dates->count() === 1 ? $dates->first() : '';
        $this->resetValidation();
        Flux::modal('extension')->show();
    }

    private function authorizeExtending(Row $row): void
    {
        // Choosing who gets more time needs a name.
        abort_if($this->activity->assignment->hidesNames(), 403);

        $this->authorize('extend', $row->current ?? Submissions::blank($this->activity, $row->student));
    }

    /** A rubric or guide works out the mark, so there is nothing to type here. */
    private function quickIsOff(): bool
    {
        return $this->item->type === 'value' && AdvancedGrading::activeForm($this->activity) !== null;
    }

    /** @param  array<string, string>  $errors  by row key */
    private function report(int $saved, array $errors, string $field = ''): void
    {
        foreach ($errors as $key => $message) {
            $this->addError("$field.$key.points", $message);
        }

        Flux::toast(variant: $errors ? 'warning' : 'success', text: trans_choice('{0}No grades were changed.|{1}1 grade was saved.|[2,*]:count grades were saved.', $saved)
            .($errors ? ' '.trans_choice('{1}1 row has a problem.|[2,*]:count rows have a problem.', count($errors)) : ''));
    }
}
