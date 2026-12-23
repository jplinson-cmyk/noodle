<?php

namespace App\Livewire\Workshop;

use App\Files\AllowedFile;
use App\Models\Activity;
use App\Models\File;
use App\Models\WorkshopSubmission;
use App\Workshop\Submissions;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;

/** One's own work, or an example made by staff. */
class SubmissionForm extends Component
{
    use WithFileUploads;

    #[Locked]
    public Activity $activity;

    #[Locked]
    public ?WorkshopSubmission $submission = null;

    #[Locked]
    public bool $example = false;

    public string $title = '';

    public string $body = '';

    /** @var array<TemporaryUploadedFile> */
    public array $uploads = [];

    /** @var list<int> saved files that go when the form is saved */
    #[Locked]
    public array $removed = [];

    /** @param  ?string  $exampleKey  an example's id or "new"; null for one's own work */
    public function mount(Activity $activity, ?string $exampleKey = null): void
    {
        abort_unless($activity->workshop !== null, 404);

        $this->example = $exampleKey !== null;
        $this->submission = match ($exampleKey) {
            null => Submissions::own($activity, Auth::user()),
            'new' => null,
            default => $activity->workshop->examples()->findOrFail((int) $exampleKey),
        };

        $this->allow();
        $this->title = (string) $this->submission?->title;
        $this->body = (string) $this->submission?->body;
    }

    public function hydrate(): void
    {
        $this->allow();
    }

    public function save(): void
    {
        $this->allow();
        $values = $this->checked();
        $user = Auth::user();

        $saved = $this->example
            ? Submissions::saveExample($this->activity, $user, $this->submission, $values, $this->uploads, $this->removed)
            : Submissions::save($this->activity, $user, $values, $this->uploads, $this->removed);

        Flux::toast(variant: 'success', text: $this->example ? __('Example saved.') : __('Your work was handed in.'));
        $this->redirectRoute(...$this->example ? ['workshops.assess', [$this->activity, $saved]] : ['activities.show', $this->activity], navigate: true);
    }

    public function deleteSubmission(): void
    {
        abort_if($this->submission === null, 404);
        Gate::authorize('delete', $this->submission);

        Submissions::delete($this->submission);
        Flux::toast(variant: 'success', text: $this->example ? __('Example deleted.') : __('Your work was taken back.'));
        $this->redirectRoute('activities.show', $this->activity, navigate: true);
    }

    public function discardUpload(int $index): void
    {
        unset($this->uploads[$index]);
        $this->uploads = array_values($this->uploads);
        $this->resetValidation();
    }

    public function removeFile(int $fileId): void
    {
        $this->removed[] = $this->savedFiles()->firstOrFail('id', $fileId)->id;
        $this->resetValidation();
    }

    /** @return Collection<int, File> */
    public function savedFiles(): Collection
    {
        return $this->submission?->files()->whereKeyNot($this->removed)->get()->toBase() ?? collect();
    }

    public function render(): View
    {
        return view('livewire.workshop.submission-form', [
            'workshop' => $this->activity->workshop,
            'files' => $this->savedFiles(),
            'canDelete' => $this->submission !== null && Gate::allows('delete', $this->submission),
        ])->title($this->heading())->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    public function heading(): string
    {
        return match (true) {
            $this->example => $this->submission ? __('Edit example submission') : __('Add example submission'),
            default => $this->submission ? __('Edit submission') : __('Add submission'),
        };
    }

    private function allow(): void
    {
        match (true) {
            $this->submission !== null => Gate::authorize('update', $this->submission),
            $this->example => Gate::authorize('update', $this->activity),
            default => Gate::authorize('create', [WorkshopSubmission::class, $this->activity]),
        };
    }

    /** @return array{title: string, body: ?string} */
    private function checked(): array
    {
        $workshop = $this->activity->workshop;
        $kept = $this->savedFiles()->count();

        $valid = $this->validate([
            'title' => ['required', 'string', 'max:200'],
            'body' => ['nullable', 'string', 'max:200000'],
            'uploads' => ['array', 'max:'.($workshop->files_mode === 'off' ? 0 : max(0, $workshop->max_files - $kept))],
            'uploads.*' => [new AllowedFile($this->activity->course)],
        ], ['uploads.max' => $workshop->files_mode === 'off'
            ? __('This workshop does not take files.')
            : trans_choice('{1}You can hand in 1 file.|[2,*]You can hand in up to :count files.', $workshop->max_files)]);

        $text = $workshop->text_mode !== 'off' && filled($valid['body']);
        $files = $kept + count($this->uploads) > 0;

        // Examples may be anything staff like; people's own work follows the settings.
        $error = match (true) {
            ! $this->example && $workshop->text_mode === 'required' && ! $text => ['body' => __('Write your text.')],
            ! $this->example && $workshop->files_mode === 'required' && ! $files => ['uploads' => __('Add a file.')],
            ! $text && ! $files => [$workshop->text_mode === 'off' ? 'uploads' : 'body' => __('Write something or add a file.')],
            default => [],
        };

        if ($error) {
            throw ValidationException::withMessages($error);
        }

        return ['title' => $valid['title'], 'body' => $text ? $valid['body'] : null];
    }
}
