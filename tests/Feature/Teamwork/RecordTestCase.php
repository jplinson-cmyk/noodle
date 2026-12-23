<?php

namespace Tests\Feature\Teamwork;

use App\Models\Activity;
use App\Models\Record;
use App\Models\RecordField;
use App\Models\RecordSet;
use App\Models\User;
use App\Records\Fields;
use App\Records\Records;

abstract class RecordTestCase extends TeamworkTestCase
{
    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $values
     */
    protected function database(array $settings = [], array $values = []): Activity
    {
        return $this->activity('database', RecordSet::class, $settings, ['title' => 'Birds'] + $values);
    }

    /** @param  list<string>|null  $choices */
    protected function field(Activity $activity, string $name, string $type = 'text', ?array $choices = null, bool $required = false): RecordField
    {
        $field = RecordField::create([
            'activity_id' => $activity->id, 'type' => $type, 'name' => $name, 'choices' => $choices, 'is_required' => $required,
            'position' => RecordField::where('activity_id', $activity->id)->count() + 1,
        ]);
        $activity->unsetRelation('recordSet');

        return $field;
    }

    /** @param  array<int, mixed>  $answers  by field id */
    protected function entry(Activity $activity, User $by, array $answers = [], ?int $groupId = null): Record
    {
        $values = collect($answers)->mapWithKeys(fn ($answer, int $id) => ["f{$id}" => $answer])->all();

        return Records::save($activity->fresh(), $by, $values, groupId: $groupId);
    }

    protected function key(RecordField $field): string
    {
        return Fields::key($field);
    }
}
