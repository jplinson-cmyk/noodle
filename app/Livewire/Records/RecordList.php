<?php

namespace App\Livewire\Records;

use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\Record;
use App\Records\Fields;
use App\Records\Records;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** The entries of a Database, shown on the activity page: search, sort, approve and delete. */
class RecordList extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Activity $activity;

    #[Url(as: 'q', except: '')]
    public string $search = '';

    /** A field id, "added", "changed" or "author". */
    #[Url]
    public string $sort = '';

    #[Url]
    public string $order = '';

    /** Only entries that wait for approval. For staff. */
    #[Url(except: false)]
    public bool $waiting = false;

    /** @var array<string, mixed> text to find in one field */
    public array $filters = [];

    /** @var array<int, mixed> entry ids */
    public array $selected = [];

    public function mount(): void
    {
        $set = $this->activity->recordSet;

        $this->sort = $this->sort ?: $set->sort_by;
        $this->order = $this->order ?: ($set->sort_descending ? 'desc' : 'asc');
        $this->filters = $set->fields->mapWithKeys(fn ($field) => [Fields::key($field) => ''])->all();
    }

    public function hydrate(): void
    {
        Gate::authorize('view', $this->activity);
    }

    public function updated(string $property): void
    {
        if ($property !== 'group' && ! str_starts_with($property, 'selected')) {
            $this->resetPage();
        }

        if (! str_starts_with($property, 'selected')) {
            $this->selected = [];
        }
    }

    public function clearSearch(): void
    {
        $this->search = '';
        $this->waiting = false;
        $this->filters = array_map(fn () => '', $this->filters);
        $this->resetPage();
    }

    public function approve(int $id, bool $approved): void
    {
        Gate::authorize('moderate', [Record::class, $this->activity]);
        Records::approve($this->visible()->findOrFail($id), $approved);
        Flux::toast(variant: 'success', text: $approved ? __('Entry approved.') : __('Approval undone.'));
    }

    public function removeEntry(int $id): void
    {
        $record = $this->visible()->findOrFail($id);
        Gate::authorize('delete', $record);
        Records::remove($record);
        Flux::toast(variant: 'success', text: __('Entry deleted.'));
    }

    public function approveSelected(): void
    {
        Gate::authorize('moderate', [Record::class, $this->activity]);
        $this->chosen()->each(fn (Record $record) => Records::approve($record, true));
        $this->selected = [];
        Flux::toast(variant: 'success', text: __('Entries approved.'));
    }

    public function deleteSelected(): void
    {
        Gate::authorize('moderate', [Record::class, $this->activity]);
        $this->chosen()->each(Records::remove(...));
        $this->selected = [];
        Flux::toast(variant: 'success', text: __('Entries deleted.'));
    }

    public function render(): View
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $set = $this->activity->recordSet;
        $fields = $set->fields;
        $staff = $user->can('moderate', [Record::class, $this->activity]);
        $create = Gate::inspect('create', [Record::class, $this->activity]);

        $query = Records::visible($user, $this->activity, $this->chosenGroup($this->activity));
        $waiting = $staff && $set->needs_approval ? (clone $query)->where('is_approved', false)->count() : 0;

        if ($staff && $this->waiting) {
            $query->where('is_approved', false);
        }

        Records::search($query, $fields, $this->search, $this->filters);
        Records::sort($query, $fields, $this->sort, $this->order === 'desc');

        $records = $query->with('values', 'files', 'user')->withCount('comments')->paginate(20);
        $records->getCollection()->each->setRelation('activity', $this->activity);

        return view('livewire.records.record-list', [
            'set' => $set,
            'fields' => $fields,
            'records' => $records,
            'staff' => $staff,
            'waitingCount' => $waiting,
            'canSetUp' => $user->can('update', $this->activity),
            'canAdd' => $create->allowed(),
            'refusal' => $staff ? null : $create->message(),
            // Asked once, not for each entry.
            'canContribute' => ! $staff && $user->can('contribute', [Record::class, $this->activity]),
            'missingToView' => Records::missingToView($user, $this->activity),
            'missingToComplete' => Records::missingToComplete($user, $this->activity),
            'filtered' => trim($this->search) !== '' || $this->waiting || array_filter($this->filters),
        ]);
    }

    /** @return Builder<Record> */
    private function visible(): Builder
    {
        return Records::visible(Auth::user(), $this->activity)->with('activity', 'user');
    }

    /** @return Collection<int, Record> only entries this person may see */
    private function chosen(): Collection
    {
        return $this->visible()->findMany(array_map(intval(...), array_filter($this->selected, is_scalar(...))));
    }
}
