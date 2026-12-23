<?php

namespace App\Livewire\My;

use App\Files\AllowedFile;
use App\Models\File;
use App\Models\PrivateFolder;
use App\Models\User;
use App\Personal\PrivateFiles as Store;
use App\Support\Preferences;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\WithFileUploads;

/** The signed-in person's own files. Every folder and file is found through that person, so another person's id is a 404. */
#[Title('Private files')]
class PrivateFiles extends Component
{
    use WithFileUploads;

    #[Locked]
    public ?int $folderId = null;

    #[Locked]
    public string $display = 'icons';

    /** @var array<int, mixed> */
    public $uploads = [];

    /** What the open window is about: file or folder, and its id. */
    #[Locked]
    public string $kind = '';

    #[Locked]
    public ?int $itemId = null;

    public string $name = '';

    /** Id of a folder; empty means the top. */
    public string $target = '';

    public function mount(): void
    {
        $this->display = Preferences::get(Auth::user(), 'files.display', 'icons');
    }

    public function show(string $display): void
    {
        abort_unless(in_array($display, ['icons', 'table', 'tree'], true), 422);
        $this->display = $display;
        Preferences::set(Auth::user(), 'files.display', $display);
    }

    public function open(?int $folderId = null): void
    {
        $this->folderId = $folderId === null ? null : $this->folder($folderId)->id;
    }

    /** Files are kept as soon as they arrive. One that is refused does not stop the others. */
    public function updatedUploads(): void
    {
        $this->resetValidation();
        $folder = $this->here();
        $added = 0;

        try {
            $this->validate(['uploads' => ['array', 'max:20']]);

            foreach ($this->uploads as $file) {
                try {
                    Validator::validate(['uploads' => $file], ['uploads' => [new AllowedFile]]);
                    Store::add($this->person(), $file, $folder);
                    $added++;
                } catch (ValidationException $refused) {
                    $this->addError('uploads', $refused->validator->errors()->first());
                }
            }
        } finally {
            $this->reset('uploads');
        }

        if ($added > 0) {
            Flux::toast(variant: 'success', text: trans_choice('File added.|:count files added.', $added));
        }
    }

    /** Opens the window for a new folder, or to rename, move or delete one thing. */
    public function ask(string $action, string $kind = 'folder', ?int $id = null): void
    {
        abort_unless(in_array($action, ['create', 'rename', 'move', 'delete'], true) && in_array($kind, ['file', 'folder'], true), 422);

        $this->resetValidation();
        $this->kind = $kind;
        $this->itemId = $id;
        $this->name = $action === 'create' ? '' : $this->item()->name;
        $this->target = (string) ($this->folderId ?? '');

        Flux::modal("files-{$action}")->show();
    }

    public function createFolder(): void
    {
        $name = $this->validName();
        PrivateFolder::create(['user_id' => Auth::id(), 'parent_id' => $this->here()?->id, 'name' => $name]);
        Flux::modal('files-create')->close();
    }

    public function rename(): void
    {
        $name = $this->validName();
        $item = $this->item();
        $item instanceof File ? Store::rename($item, $name) : $item->update(['name' => $name]);
        Flux::modal('files-rename')->close();
    }

    public function move(): void
    {
        $into = $this->target === '' ? null : $this->folder((int) $this->target);
        $item = $this->item();
        $item instanceof File ? Store::put($item, $into) : Store::moveFolder($item, $into);
        Flux::modal('files-move')->close();
    }

    public function delete(): void
    {
        $item = $this->item();
        $item instanceof File ? Store::delete($item) : Store::deleteFolder(Auth::user(), $item);
        Flux::modal('files-delete')->close();
    }

    public function render(): View
    {
        $user = Auth::user();
        $all = Store::folders($user)->orderBy('name')->get()->keyBy('id');
        $here = $this->folderId ? $all->get($this->folderId) : null;

        return view('livewire.my.private-files', [
            'path' => $this->path($here, $all),
            'folders' => $all->where('parent_id', $here?->id)->toBase(),
            // The tree shows every folder at once; the other two show one.
            'tree' => $this->display === 'tree' ? ['folders' => $all->toBase()->groupBy(fn (PrivateFolder $folder) => $folder->parent_id ?? 0), 'files' => Store::byFolder($user)] : null,
            'files' => Store::in($user, $here)->orderBy('name')->get()->toBase(),
            'targets' => $all->toBase()->map(fn (PrivateFolder $folder) => $this->path($folder, $all)->pluck('name')->implode(' / '))->sort(),
            'used' => Store::used($user),
        ]);
    }

    private function here(): ?PrivateFolder
    {
        return $this->folderId ? $this->folder($this->folderId) : null;
    }

    private function folder(int $id): PrivateFolder
    {
        return Store::folders($this->person())->findOrFail($id);
    }

    private function item(): File|PrivateFolder
    {
        return $this->kind === 'file' ? Store::of($this->person())->findOrFail($this->itemId) : $this->folder((int) $this->itemId);
    }

    private function person(): User
    {
        return Auth::user();
    }

    /** Slashes would make folders inside the ZIP file, and dots alone would point outside it. */
    private function validName(): string
    {
        return trim($this->validate(
            ['name' => ['required', 'string', 'max:100', 'regex:/^[^\/\\\\\x00-\x1F]+$/u', 'not_regex:/^\s*\.+\s*$/']],
            ['name.regex' => __('A name cannot have slashes.'), 'name.not_regex' => __('Use at least one letter or number.')],
        )['name']);
    }

    /** @return Collection<int, PrivateFolder> from the top down */
    private function path(?PrivateFolder $folder, Collection $all): Collection
    {
        $path = collect();

        for (; $folder; $folder = $all->get($folder->parent_id)) {
            $path->prepend($folder);
        }

        return $path;
    }
}
