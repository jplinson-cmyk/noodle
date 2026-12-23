<?php

namespace App\Livewire\Glossary;

use App\Glossary\Entries;
use App\Glossary\GlossaryType;
use App\Models\Activity;
use App\Models\GlossaryEntry;
use App\Models\User;
use App\Support\Text;
use Flux\Flux;
use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** Browse and search the entries, shown on the activity page. */
class GlossaryHome extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    /** alphabet, category, date, author or pending */
    #[Url]
    public string $browse = 'alphabet';

    /** One capital letter, "special", or "" for all. */
    #[Url]
    public string $letter = '';

    /** A category id, "none", or "" for all. */
    #[Url]
    public string $category = '';

    /** newest, oldest or updated */
    #[Url]
    public string $sort = 'newest';

    #[Url]
    public string $search = '';

    #[Url]
    public bool $fullText = true;

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
    }

    public function updated(): void
    {
        $this->resetPage();
    }

    public function show(string $browse): void
    {
        $this->reset('letter', 'category', 'sort', 'search');
        $this->browse = $browse;
        $this->resetPage();
    }

    public function pickLetter(string $letter): void
    {
        $this->letter = $letter;
        $this->search = '';
        $this->resetPage();
    }

    public function approve(int $id, bool $approved): void
    {
        $entry = $this->entry($id);
        Gate::authorize('approve', $entry);

        Entries::approve($entry, $approved);
        Flux::toast(variant: 'success', text: $approved ? __('Entry approved.') : __('Entry hidden from students until you approve it.'));
    }

    public function delete(int $id): void
    {
        $entry = $this->entry($id);
        Gate::authorize('update', $entry);

        Entries::delete($entry);
        Flux::toast(variant: 'success', text: __('Entry deleted.'));
    }

    public function render(): View
    {
        $glossary = $this->activity->glossary;
        $staff = Auth::user()->canMark($this->activity->course);
        $withAuthor = GlossaryType::namesAuthors($glossary);
        $tabs = [
            'alphabet' => __('Browse by alphabet'),
            'category' => __('Browse by category'),
            'date' => __('Browse by date'),
            // A layout without authors must not name them in another place.
            ...$withAuthor ? ['author' => __('Browse by author')] : [],
            ...$staff ? ['pending' => __('Pending approval (:n)', ['n' => $glossary->entries()->where('is_approved', false)->count()])] : [],
        ];

        $browse = array_key_exists($this->browse, $tabs) ? $this->browse : 'alphabet';
        $entries = $this->entries($browse);
        // The policy asks each entry for its activity, so hand it over instead of loading it for every row.
        $entries->getCollection()->each->setRelation('activity', $this->activity);

        return view('livewire.glossary.glossary-home', [
            'glossary' => $glossary,
            'tabs' => $tabs,
            'current' => $browse,
            'entries' => $entries,
            'staff' => $staff,
            'categories' => $browse === 'category' ? $glossary->categories : collect(),
            'withAuthor' => $withAuthor || $browse === 'pending',
            'canPrint' => $staff || $glossary->allows_print,
        ]);
    }

    /** @return LengthAwarePaginator<int, GlossaryEntry> */
    private function entries(string $browse): LengthAwarePaginator
    {
        $query = Entries::visibleTo($this->activity, Auth::user())
            ->with(['aliases', 'files', 'categories:id,name', 'user'])
            ->withCount('comments');

        $term = trim($this->search);

        if ($term !== '') {
            $query->where(fn (Builder $either) => $either
                ->where(fn (Builder $concept) => Text::contains($concept, 'concept', $term))
                ->orWhereHas('aliases', fn (Builder $alias) => Text::contains($alias, 'name', $term))
                ->when($this->fullText, fn (Builder $q) => $q->orWhere(fn (Builder $definition) => Text::contains($definition, 'definition', $term))));
        } elseif ($browse === 'alphabet' && $this->letter === 'special') {
            foreach (range('a', 'z') as $letter) {
                $query->whereNotLike('sort_key', "{$letter}%");
            }
        } elseif ($browse === 'alphabet' && preg_match('/^[A-Z]$/', $this->letter)) {
            $query->whereLike('sort_key', strtolower($this->letter).'%');
        } elseif ($browse === 'category' && $this->category === 'none') {
            $query->whereDoesntHave('categories');
        } elseif ($browse === 'category' && ctype_digit($this->category)) {
            $query->whereHas('categories', fn (Builder $category) => $category->whereKey((int) $this->category));
        }

        if ($browse === 'pending') {
            $query->where('is_approved', false);
        }

        match ($browse) {
            'date' => match ($this->sort) {
                'oldest' => $query->orderBy('created_at'),
                'updated' => $query->orderByDesc('updated_at'),
                default => $query->orderByDesc('created_at'),
            },
            'author' => $query->orderBy(User::select('name')->whereColumn('users.id', 'glossary_entries.user_id')),
            default => $query,
        };

        return $query->orderBy('sort_key')->orderBy('id')->paginate($this->activity->glossary->per_page);
    }

    private function entry(int $id): GlossaryEntry
    {
        return Entries::visibleTo($this->activity, Auth::user())->findOrFail($id);
    }
}
