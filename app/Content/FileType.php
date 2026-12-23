<?php

namespace App\Content;

use App\Activities\ActivityType;
use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class FileType extends ActivityType
{
    public function key(): string
    {
        return 'file';
    }

    public function label(): string
    {
        return __('File');
    }

    public function description(): string
    {
        return __('A document, image or recording to open or download.');
    }

    public function icon(): string
    {
        return 'paper-clip';
    }

    public function category(): string
    {
        return 'resource';
    }

    public function defaults(): array
    {
        return ['file' => null, 'display' => 'auto', 'show_size' => false, 'show_type' => false, 'show_date' => false];
    }

    public function rules(): array
    {
        return [
            'file' => ['nullable', new AllowedFile],
            'display' => ['required', Rule::in(['auto', 'embed', 'download', 'open', 'popup'])],
            'show_size' => ['boolean'],
            'show_type' => ['boolean'],
            'show_date' => ['boolean'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.content.settings.file';
    }

    public function load(Activity $a): array
    {
        return ($a->fileResource?->only('display', 'show_size', 'show_type', 'show_date') ?? []) + $this->defaults();
    }

    public function save(Activity $a, array $settings): void
    {
        $current = $a->files()->where('collection', 'content')->get();

        if ($settings['file']) {
            FileStore::store($a, $settings['file'], 'content', auth()->user());
            $current->each(fn (File $file) => FileStore::delete($file));
        } elseif ($current->isEmpty()) {
            throw ValidationException::withMessages(['settings.file' => __('Choose a file.')]);
        }

        unset($settings['file']);
        $a->fileResource()->updateOrCreate([], $settings);
    }

    /** The line of file facts under the name on the course page. */
    public function inlineView(): ?string
    {
        return 'livewire.resources.inline.file';
    }

    public function component(): string
    {
        return 'content.activity-content';
    }
}
