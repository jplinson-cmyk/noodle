<?php

namespace App\Resources;

use App\Activities\ActivityType;
use App\Models\Activity;
use App\Models\BookChapter;
use Illuminate\Validation\Rule;

class BookType extends ActivityType
{
    public function key(): string
    {
        return 'book';
    }

    public function label(): string
    {
        return __('Book');
    }

    public function description(): string
    {
        return __('Longer reading in chapters, with a table of contents.');
    }

    public function icon(): string
    {
        return 'book-open';
    }

    public function category(): string
    {
        return 'resource';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function completionLabel(string $rule): string
    {
        return $rule === 'submitted' ? __('Reach the last chapter') : parent::completionLabel($rule);
    }

    public function defaults(): array
    {
        return ['numbering' => 'numbers', 'custom_titles' => false];
    }

    public function rules(): array
    {
        return [
            'numbering' => ['required', Rule::in(['none', 'numbers', 'bullets', 'indented'])],
            'custom_titles' => ['boolean'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.resources.settings.book';
    }

    public function load(Activity $a): array
    {
        return ($a->book?->only('numbering', 'custom_titles') ?? []) + $this->defaults();
    }

    public function save(Activity $a, array $settings): void
    {
        $a->book()->updateOrCreate([], $settings);
    }

    public function duplicate(Activity $from, Activity $to): void
    {
        $this->save($to, $from->book->only('numbering', 'custom_titles'));

        $from->book->chapters->each(function (BookChapter $chapter) use ($to) {
            $copy = $chapter->replicate();
            $copy->forceFill(['activity_id' => $to->id])->save();
            $copy->update(['body' => BodyImages::copy($chapter, $copy, $chapter->body)]);
        });
    }

    public function component(): string
    {
        return 'resources.book-view';
    }
}
