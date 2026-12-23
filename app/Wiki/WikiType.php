<?php

namespace App\Wiki;

use App\Activities\ActivityType;
use App\Models\Activity;
use App\Models\WikiPage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class WikiType extends ActivityType
{
    public function key(): string
    {
        return 'wiki';
    }

    public function label(): string
    {
        return __('Wiki');
    }

    public function description(): string
    {
        return __('Linked pages that people write and improve together.');
    }

    public function icon(): string
    {
        return 'document-duplicate';
    }

    public function category(): string
    {
        return 'collaboration';
    }

    public function defaults(): array
    {
        return ['mode' => 'collaborative', 'first_page' => ''];
    }

    public function rules(): array
    {
        return [
            'mode' => ['required', Rule::in(['collaborative', 'individual'])],
            // Square brackets and the bar have a meaning inside page links.
            'first_page' => ['required', 'string', 'max:'.WikiPages::TITLE_LENGTH, 'not_regex:/[\[\]|]/'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.wiki.settings';
    }

    public function load(Activity $a): array
    {
        return ($a->wiki?->only('mode', 'first_page') ?? []) + $this->defaults();
    }

    /** The first page keeps its name, and once somebody has written, pages keep their owner. */
    public function save(Activity $a, array $settings): void
    {
        $wiki = $a->wiki()->firstOrNew();

        if (! $wiki->exists) {
            $wiki->first_page = Str::squish($settings['first_page']);
        }

        if (! self::isStarted($a)) {
            $wiki->mode = $settings['mode'];
        }

        $wiki->save();
        $a->setRelation('wiki', $wiki);
    }

    public static function isStarted(Activity $a): bool
    {
        return WikiPage::withTrashed()->where('activity_id', $a->id)->exists();
    }

    public function reset(Activity $a): void
    {
        WikiPages::clear($a);
    }

    public function component(): string
    {
        return 'wiki.wiki-view';
    }
}
