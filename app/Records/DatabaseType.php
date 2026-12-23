<?php

namespace App\Records;

use App\Activities\ActivityType;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Support\LocalTime;
use Illuminate\Support\Arr;
use Illuminate\Validation\ValidationException;

class DatabaseType extends ActivityType
{
    private const SWITCHES = ['needs_approval', 'edit_approved', 'allows_comments'];

    private const NUMBERS = ['entries_to_complete', 'entries_to_view', 'max_entries'];

    public function key(): string
    {
        return 'database';
    }

    public function label(): string
    {
        return __('Database');
    }

    public function description(): string
    {
        return __('A collection that students fill in together, one form for each entry, such as a gallery or a list of sources.');
    }

    public function icon(): string
    {
        return 'circle-stack';
    }

    public function category(): string
    {
        return 'collaboration';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function defaults(): array
    {
        return [
            ...array_fill_keys(self::SWITCHES, false),
            ...array_fill_keys(self::NUMBERS, 0),
            'read_only_from' => null,
            'read_only_until' => null,
        ];
    }

    public function rules(): array
    {
        return [
            ...array_fill_keys(self::SWITCHES, ['boolean']),
            ...array_fill_keys(self::NUMBERS, ['required', 'integer', 'min:0', 'max:1000']),
            'read_only_from' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'read_only_until' => ['nullable', 'date_format:Y-m-d\TH:i'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.records.settings';
    }

    public function load(Activity $a): array
    {
        return $a->recordSet ? [
            ...$a->recordSet->only([...self::SWITCHES, ...self::NUMBERS]),
            'read_only_from' => LocalTime::forInput($a->recordSet->read_only_from),
            'read_only_until' => LocalTime::forInput($a->recordSet->read_only_until),
        ] : $this->defaults();
    }

    public function save(Activity $a, array $settings): void
    {
        $from = LocalTime::toUtc($settings['read_only_from'] ?? null);
        $until = LocalTime::toUtc($settings['read_only_until'] ?? null);

        if ($from && $until && $until->lte($from)) {
            throw ValidationException::withMessages(['settings.read_only_until' => __('The end must be after the start.')]);
        }

        if ($settings['max_entries'] > 0 && max($settings['entries_to_complete'], $settings['entries_to_view']) > $settings['max_entries']) {
            throw ValidationException::withMessages(['settings.max_entries' => __('Students could never add enough entries. Allow at least as many as you ask for.')]);
        }

        $set = $a->recordSet()->updateOrCreate([], [
            ...Arr::only($settings, [...self::SWITCHES, ...self::NUMBERS]),
            'read_only_from' => $from,
            'read_only_until' => $until,
        ]);
        $a->setRelation('recordSet', $set);

        if ($set->wasChanged('entries_to_complete') && $a->completion_rule === CompletionRule::Submitted) {
            Completion::recheck($a);
        }
    }

    /** The fields and layouts go along, the entries do not. */
    public function duplicate(Activity $from, Activity $to): void
    {
        $old = $from->recordSet;
        $set = $to->recordSet()->make(Arr::except($old->getAttributes(), ['activity_id', 'created_at', 'updated_at']));
        $set->save();

        foreach ($old->fields as $field) {
            $copy = $set->fields()->create($field->only('type', 'name', 'description', 'is_required', 'choices', 'position'));

            if ($old->sort_by === (string) $field->id) {
                $set->update(['sort_by' => (string) $copy->id]);
            }
        }
    }

    public function reset(Activity $a): void
    {
        Records::erase($a);
    }

    public function submitters(Activity $a): array
    {
        return Records::finished($a);
    }

    /** Tabs beside Settings, for those who set the activity up. */
    public function staffLinks(Activity $a): array
    {
        return auth()->user()?->can('update', $a) ? [
            ['label' => __('Fields'), 'url' => route('records.fields', $a)],
            ['label' => __('Templates'), 'url' => route('records.templates', $a)],
            ['label' => __('Presets'), 'url' => route('records.presets', $a)],
        ] : [];
    }

    public function component(): string
    {
        return 'records.record-list';
    }
}
