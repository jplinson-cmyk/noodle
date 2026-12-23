<?php

namespace App\Resources;

use App\Activities\ActivityType;
use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;
use Illuminate\Validation\ValidationException;

/** Has no page of its own: its text (activities.intro) and recording are printed on the course page. */
class LabelType extends ActivityType
{
    public function key(): string
    {
        return 'label';
    }

    public function label(): string
    {
        return __('Text and media area');
    }

    public function description(): string
    {
        return __('Text, pictures, sound or video shown directly on the course page.');
    }

    public function icon(): string
    {
        return 'bars-3-bottom-left';
    }

    public function category(): string
    {
        return 'resource';
    }

    public function showsInline(): bool
    {
        return true;
    }

    public function inlineView(): ?string
    {
        return 'livewire.resources.inline.label';
    }

    public function completionRules(): array
    {
        return ['none', 'manual'];
    }

    public function defaults(): array
    {
        return ['image' => null, 'image_alt' => '', 'media' => null, 'remove_media' => false];
    }

    public function rules(): array
    {
        return [
            'image' => BodyImages::rules(),
            'image_alt' => ['nullable', 'required_with:settings.image', 'string', 'max:300'],
            'media' => ['nullable', new AllowedFile, 'extensions:mp3,m4a,wav,ogg,mp4,webm,mov'],
            'remove_media' => ['boolean'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.resources.settings.label';
    }

    public function load(Activity $a): array
    {
        return $this->defaults();
    }

    public function save(Activity $a, array $settings): void
    {
        $body = BodyImages::append($a, (string) $a->intro, $settings['image'], $settings['image_alt']);
        $a->forceFill(['intro' => $body ?: null])->save();
        BodyImages::prune($a, $body);

        if ($settings['media'] || $settings['remove_media']) {
            $a->files()->where('collection', 'media')->get()->each(fn (File $file) => FileStore::delete($file));
        }

        if ($settings['media']) {
            FileStore::store($a, $settings['media'], 'media', auth()->user());
        }

        if ($body === '' && $a->files()->where('collection', 'media')->doesntExist()) {
            throw ValidationException::withMessages(['intro' => __('Write some text, or add a picture or recording.')]);
        }
    }

    public function duplicate(Activity $from, Activity $to): void
    {
        $from->files()->where('collection', 'media')->get()->each(fn (File $file) => FileStore::copy($file, $to));
        $to->forceFill(['intro' => $from->intro === null ? null : BodyImages::copy($from, $to, $from->intro)])->save();
    }

    public function component(): string
    {
        return 'resources.label-view';
    }
}
