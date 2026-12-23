<?php

namespace App\Glossary;

use App\Activities\ActivityType;
use App\Models\Activity;
use App\Models\Glossary;
use App\Models\GlossaryCategory;
use App\Models\GlossaryEntry;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;

class GlossaryType extends ActivityType
{
    /** @return array<string, string> how the entries are laid out */
    public static function formats(): array
    {
        return [
            'dictionary' => __('Simple, dictionary style'),
            'continuous' => __('Continuous without author'),
            'full_author' => __('Full with author'),
            'full' => __('Full without author'),
            'encyclopedia' => __('Encyclopedia'),
            'list' => __('Entry list'),
            'faq' => __('Questions and answers'),
        ];
    }

    public static function namesAuthors(Glossary $glossary): bool
    {
        return in_array($glossary->display_format, ['full_author', 'encyclopedia'], true);
    }

    public function key(): string
    {
        return 'glossary';
    }

    public function label(): string
    {
        return __('Glossary');
    }

    public function description(): string
    {
        return __('A dictionary of terms that the class can build together.');
    }

    public function icon(): string
    {
        return 'language';
    }

    public function category(): string
    {
        return 'collaboration';
    }

    public function usesGroups(): bool
    {
        return false;
    }

    public function defaults(): array
    {
        return [
            'approves_by_default' => true,
            'always_editable' => true,
            'allows_duplicates' => false,
            'allows_comments' => false,
            'auto_links' => false,
            'display_format' => 'dictionary',
            'per_page' => 10,
            'shows_alphabet' => true,
            'shows_all' => true,
            'shows_special' => true,
            'allows_print' => true,
        ];
    }

    public function rules(): array
    {
        return [
            ...array_map(fn () => ['required', 'boolean'], array_filter($this->defaults(), is_bool(...))),
            'display_format' => ['required', Rule::in(array_keys(self::formats()))],
            'per_page' => ['required', 'integer', 'between:1,200'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.glossary.settings';
    }

    public function load(Activity $a): array
    {
        return $a->glossary->only(array_keys($this->defaults()));
    }

    public function save(Activity $a, array $settings): void
    {
        $a->glossary()->updateOrCreate([], $settings);
    }

    public function component(): string
    {
        return 'glossary.glossary-home';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function staffLinks(Activity $a): array
    {
        return Gate::allows('update', $a) ? [
            ['label' => __('Categories'), 'url' => route('glossary.categories', $a)],
            ['label' => __('Import and export'), 'url' => route('glossary.import', $a)],
        ] : [];
    }

    /** Categories are part of the set-up; entries are people's work. */
    public function duplicate(Activity $from, Activity $to): void
    {
        parent::duplicate($from, $to);

        $from->glossary->categories->each(fn (GlossaryCategory $category) => $category->replicate()->fill(['activity_id' => $to->id])->save());
    }

    public function reset(Activity $a): void
    {
        $a->glossary->entries()->get()->each(fn (GlossaryEntry $entry) => Entries::delete($entry));
    }

    public function submitters(Activity $a): array
    {
        return $a->glossary->entries()->distinct()->pluck('user_id')->all();
    }
}
