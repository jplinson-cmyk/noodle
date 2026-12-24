<?php

namespace App\Content;

use App\Activities\ActivityType;
use App\Activities\ActivityTypes;
use App\Models\Activity;

/** A section inside a section. The activity row holds its place; its contents sit in $activity->subsection. */
class SubsectionType extends ActivityType
{
    public const KEY = 'subsection';

    public function key(): string
    {
        return self::KEY;
    }

    public function label(): string
    {
        return __('Subsection');
    }

    public function description(): string
    {
        return __('A titled group inside a section, to keep long sections tidy.');
    }

    public function icon(): string
    {
        return 'rectangle-group';
    }

    public function usesGroups(): bool
    {
        return false;
    }

    public function defaults(): array
    {
        return [];
    }

    public function rules(): array
    {
        return [];
    }

    public function settingsView(): string
    {
        return 'livewire.content.settings.subsection';
    }

    public function load(Activity $a): array
    {
        return [];
    }

    public function save(Activity $a, array $settings): void
    {
        $a->subsection()->firstOrCreate([], ['course_id' => $a->course_id, 'title' => '', 'position' => 0]);
    }

    public function component(): string
    {
        return 'content.activity-content';
    }

    public function completionRules(): array
    {
        return ['none'];
    }

    public function showsInline(): bool
    {
        return true;
    }

    public function inlineView(): ?string
    {
        return 'livewire.content.course-subsection';
    }

    public function duplicate(Activity $from, Activity $to): void
    {
        $this->save($to, []);

        $from->subsection?->activities()->whereIn('type', array_keys(ActivityTypes::all()))->get()->each(fn (Activity $inside) => Outline::duplicate($inside, $to->subsection()->sole()));
    }
}
