<?php

namespace App\Content;

use App\Activities\ActivityType;
use App\Models\Activity;
use App\Resources\BodyImages;

class PageType extends ActivityType
{
    public function key(): string
    {
        return 'page';
    }

    public function label(): string
    {
        return __('Page');
    }

    public function description(): string
    {
        return __('Text and images to read on the site.');
    }

    public function icon(): string
    {
        return 'document-text';
    }

    public function category(): string
    {
        return 'resource';
    }

    public function defaults(): array
    {
        return ['body' => '', 'image' => null, 'image_alt' => '', 'show_title' => true, 'show_description' => true, 'show_modified' => true];
    }

    public function rules(): array
    {
        return [
            'body' => ['nullable', 'required_without:settings.image', 'string', 'max:200000'],
            'image' => BodyImages::rules(),
            'image_alt' => ['nullable', 'required_with:settings.image', 'string', 'max:300'],
            'show_title' => ['boolean'],
            'show_description' => ['boolean'],
            'show_modified' => ['boolean'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.content.settings.page';
    }

    public function load(Activity $a): array
    {
        return ($a->page?->only('body', 'show_title', 'show_description', 'show_modified') ?? []) + $this->defaults();
    }

    public function save(Activity $a, array $settings): void
    {
        $body = BodyImages::append($a, (string) $settings['body'], $settings['image'], $settings['image_alt']);

        $a->page()->updateOrCreate([], [
            'body' => $body,
            'show_title' => $settings['show_title'],
            'show_description' => $settings['show_description'],
            'show_modified' => $settings['show_modified'],
        ]);

        BodyImages::prune($a, $body);
    }

    public function duplicate(Activity $from, Activity $to): void
    {
        $to->page()->create([
            ...$from->page->only('show_title', 'show_description', 'show_modified'),
            'body' => BodyImages::copy($from, $to, $from->page->body),
        ]);
    }

    public function component(): string
    {
        return 'content.activity-content';
    }
}
