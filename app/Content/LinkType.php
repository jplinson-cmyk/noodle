<?php

namespace App\Content;

use App\Activities\ActivityType;
use App\Models\Activity;
use Illuminate\Validation\Rule;

class LinkType extends ActivityType
{
    public function key(): string
    {
        return 'link';
    }

    public function label(): string
    {
        return __('URL');
    }

    public function description(): string
    {
        return __('The address of another website, opened from the course page or shown inside it.');
    }

    public function icon(): string
    {
        return 'link';
    }

    public function category(): string
    {
        return 'resource';
    }

    public function defaults(): array
    {
        return ['url' => '', 'display' => 'auto'];
    }

    public function rules(): array
    {
        return [
            'url' => ['required', 'string', 'max:2048', 'url:http,https'],
            'display' => ['required', Rule::in(['auto', 'embed', 'open', 'popup'])],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.content.settings.link';
    }

    public function load(Activity $a): array
    {
        return ($a->link?->only('url', 'display') ?? []) + $this->defaults();
    }

    public function save(Activity $a, array $settings): void
    {
        $a->link()->updateOrCreate([], $settings);
    }

    public function component(): string
    {
        return 'content.activity-content';
    }
}
