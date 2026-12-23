<?php

namespace App\Livewire\Resources;

use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;
use App\Resources\FolderContents;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;

/** Where teachers fill a Folder: add, rename, move and delete its files. */
class FolderFiles extends Component
{
    use WithFileUploads;

    #[Locked]
    public Activity $activity;

    /** @var array<int, mixed> */
    public array $uploads = [];

    public string $into = '';

    /** The file open in the rename and move form. */
    #[Locked]
    public ?int $editing = null;

    public string $name = '';

    public string $folder = '';

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'folder', 404);
        Gate::authorize('update', $activity);
    }

    public function hydrate(): void
    {
        Gate::authorize('update', $this->activity);
    }

    public function addFiles(): void
    {
        $this->validate([
            'uploads' => ['required', 'array', 'max:20'],
            'uploads.*' => [new AllowedFile($this->activity->course)],
            'into' => $this->folderRules(),
        ], attributes: ['uploads' => __('files'), 'into' => __('folder')]);

        foreach ($this->uploads as $file) {
            FolderContents::add($this->activity, $file, FolderContents::path($this->into), Auth::user());
        }

        $this->reset('uploads');
    }

    public function editFile(int $id): void
    {
        $file = $this->file($id);

        $this->resetValidation();
        $this->editing = $file->id;
        $this->name = pathinfo($file->name, PATHINFO_FILENAME);
        $this->folder = (string) $file->folder;
    }

    public function cancelEdit(): void
    {
        $this->editing = null;
    }

    public function saveFile(): void
    {
        $file = $this->file((int) $this->editing);

        $this->validate([
            'name' => ['required', 'string', 'max:200', 'not_regex:#[/\\\\:*?"<>|\x00-\x1F\x7F]#'],
            'folder' => $this->folderRules(),
        ], ['name.not_regex' => __('A name cannot contain / \\ : * ? " < > or |.')]);

        // The ending stays: it decides which program opens the file.
        FolderContents::place($file, FolderContents::path($this->folder), trim($this->name).'.'.pathinfo($file->name, PATHINFO_EXTENSION));

        $this->editing = null;
    }

    public function removeFile(int $id): void
    {
        FileStore::delete($this->file($id));
        $this->editing = null;
    }

    public function render(): View
    {
        $files = FolderContents::files($this->activity);

        return view('livewire.resources.folder-files', [
            'files' => $files,
            'folders' => $files->pluck('folder')->filter()->unique()->values(),
        ])->title(__('Files in :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function file(int $id): File
    {
        return $this->activity->files()->where('collection', 'folder')->findOrFail($id);
    }

    /** @return list<mixed> */
    private function folderRules(): array
    {
        return ['nullable', 'string', 'max:200', function (string $attribute, string $value, \Closure $fail) {
            if (substr_count((string) FolderContents::path($value), '/') >= FolderContents::MAX_DEPTH) {
                $fail(__('Use at most :number folders inside each other.', ['number' => FolderContents::MAX_DEPTH]));
            }
        }];
    }
}
