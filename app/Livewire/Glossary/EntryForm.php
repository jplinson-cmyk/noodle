<?php

namespace App\Livewire\Glossary;

use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Glossary\Entries;
use App\Models\Activity;
use App\Models\GlossaryEntry;
use Closure;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;

/** Adds an entry or changes one. */
class EntryForm extends Component
{
    use WithFileUploads;

    private const MAX_FILES = 5;

    #[Locked]
    public Activity $activity;

    #[Locked]
    public ?int $entryId = null;

    public string $concept = '';

    public ?string $definition = '';

    /** Other words for the same thing, one on each line. */
    public ?string $aliases = '';

    /** @var list<string> */
    public array $categories = [];

    public bool $is_linked = false;

    public bool $is_case_sensitive = false;

    public bool $is_whole_word = true;

    /** @var list<mixed> */
    public array $uploads = [];

    public function mount(Activity $activity, ?string $entry = null): void
    {
        abort_unless($activity->type === 'glossary', 404);

        if ($entry === null) {
            Gate::authorize('create', [GlossaryEntry::class, $activity]);
            $this->is_linked = $activity->glossary->auto_links;

            return;
        }

        $row = $this->entry((int) $entry);
        $this->entryId = $row->id;
        $this->fill($row->only('concept', 'definition', 'is_linked', 'is_case_sensitive', 'is_whole_word'));
        $this->aliases = $row->aliases->pluck('name')->implode("\n");
        $this->categories = $row->categories->map(fn ($category) => (string) $category->id)->all();
    }

    /** Runs on every later request too, so someone who loses the right to write loses the form at once. */
    public function hydrate(): void
    {
        $this->entryId ? $this->entry($this->entryId) : Gate::authorize('create', [GlossaryEntry::class, $this->activity]);
    }

    public function save(): void
    {
        $entry = $this->entryId ? $this->entry($this->entryId) : null;
        $entry || Gate::authorize('create', [GlossaryEntry::class, $this->activity]);

        $this->concept = Str::squish($this->concept);
        $names = collect(preg_split('/\R/u', (string) $this->aliases))->map(fn (string $name) => Str::squish($name))->filter(fn (string $name) => $name !== '')
            ->unique(fn (string $name) => Str::lower($name))->values();
        $kept = $entry?->files()->count() ?? 0;

        $valid = $this->validate([
            'concept' => ['required', 'string', 'max:200', function (string $field, string $value, Closure $fail) {
                if (! $this->activity->glossary->allows_duplicates && Entries::exists($this->activity, $value, $this->entryId)) {
                    $fail(__('This concept is already in the glossary.'));
                }
            }],
            'definition' => ['required', 'string', 'max:50000'],
            'aliases' => ['nullable', 'string', function (string $field, string $value, Closure $fail) use ($names) {
                if ($names->count() > 20 || $names->contains(fn (string $name) => Str::length($name) > 200)) {
                    $fail(__('Use at most 20 keywords, each up to 200 characters.'));
                }
            }],
            'categories' => ['array'],
            'categories.*' => ['integer', Rule::exists('glossary_categories', 'id')->where('activity_id', $this->activity->id)],
            'is_linked' => ['boolean'],
            'is_case_sensitive' => ['boolean'],
            'is_whole_word' => ['boolean'],
            'uploads' => ['array', 'max:'.max(0, self::MAX_FILES - $kept)],
            'uploads.*' => [new AllowedFile($this->activity->course)],
        ], ['uploads.max' => __('An entry can have :n files.', ['n' => self::MAX_FILES])]);

        $saved = Entries::save($this->activity, Auth::user(), $entry, [
            ...$valid,
            'aliases' => $names->all(),
            'categories' => array_map(intval(...), $valid['categories']),
        ], $valid['uploads']);
        // Kept, so a second click changes this entry instead of adding another.
        $this->entryId = $saved->id;

        session()->flash('status', $saved->is_approved ? __('Entry saved.') : __('Entry saved. It appears for everyone when a teacher approves it.'));
        $this->redirect(route('glossary.entry', [$this->activity, $saved->id]), navigate: true);
    }

    /** A file that is not allowed is dropped at once, so the rest of the form can still be saved. */
    public function updatedUploads(): void
    {
        try {
            $this->validate(['uploads.*' => [new AllowedFile($this->activity->course)]]);
        } catch (ValidationException $refused) {
            $this->uploads = [];

            throw $refused;
        }
    }

    public function dropUpload(int $index): void
    {
        unset($this->uploads[$index]);
        $this->uploads = array_values($this->uploads);
    }

    public function removeFile(int $id): void
    {
        FileStore::delete($this->entry((int) $this->entryId)->files()->findOrFail($id));
    }

    public function render(): View
    {
        return view('livewire.glossary.entry-form', [
            'choices' => $this->activity->glossary->categories,
            'files' => $this->entryId ? $this->entry($this->entryId)->files : collect(),
        ])->title($this->entryId ? __('Edit entry') : __('Add entry'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function entry(int $id): GlossaryEntry
    {
        $entry = Entries::visibleTo($this->activity, Auth::user())->findOrFail($id);
        Gate::authorize('update', $entry);

        return $entry;
    }
}
