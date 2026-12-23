<?php

namespace App\Resources;

use App\Activities\ActivityType;
use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;

class FolderType extends ActivityType
{
    public function key(): string
    {
        return 'folder';
    }

    public function label(): string
    {
        return __('Folder');
    }

    public function description(): string
    {
        return __('Several files together under one name.');
    }

    public function icon(): string
    {
        return 'folder';
    }

    public function category(): string
    {
        return 'resource';
    }

    public function defaults(): array
    {
        return ['files' => [], 'inline' => 0, 'show_expanded' => true, 'show_download' => true];
    }

    public function rules(): array
    {
        return [
            'files' => ['array', 'max:20'],
            'files.*' => [new AllowedFile],
            'inline' => ['boolean'],
            'show_expanded' => ['boolean'],
            'show_download' => ['boolean'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.resources.settings.folder';
    }

    public function load(Activity $a): array
    {
        // A number, because a menu in the browser cannot match its options against true and false.
        return $a->folder
            ? ['inline' => (int) $a->folder->inline, ...$a->folder->only('show_expanded', 'show_download')] + $this->defaults()
            : $this->defaults();
    }

    public function save(Activity $a, array $settings): void
    {
        foreach ($settings['files'] as $file) {
            FolderContents::add($a, $file, null, auth()->user());
        }

        unset($settings['files']);
        $a->folder()->updateOrCreate([], $settings);
    }

    public function duplicate(Activity $from, Activity $to): void
    {
        $from->files()->where('collection', 'folder')->get()->each(fn (File $file) => FileStore::copy($file, $to));
        $to->folder()->create($from->folder->only('inline', 'show_expanded', 'show_download'));
    }

    /** Prints nothing unless this folder is set to show its files on the course page. */
    public function inlineView(): ?string
    {
        return 'livewire.resources.inline.folder';
    }

    public function component(): string
    {
        return 'content.activity-content';
    }
}
