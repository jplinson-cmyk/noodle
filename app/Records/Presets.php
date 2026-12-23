<?php

namespace App\Records;

use App\Models\Activity;
use App\Models\RecordField;
use App\Models\RecordSet;
use App\Support\Text;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** Ready-made sets of fields and layouts: the ones that come with Noodle, and files saved from another Database. */
final class Presets
{
    /** Marks a preset file, so any other JSON file is refused. */
    private const FORMAT = 'noodle-database-1';

    /** @return array<string, array{label: string, description: string, fields: list<array<string, mixed>>, list_template?: string, single_template?: string}> */
    public static function ready(): array
    {
        return [
            'gallery' => [
                'label' => __('Picture gallery'),
                'description' => __('One picture for each entry, with a title and a few words about it.'),
                'fields' => [
                    self::field('text', __('Title'), required: true),
                    self::field('picture', __('Picture'), required: true),
                    self::field('textarea', __('About this picture')),
                ],
            ],
            'journal' => [
                'label' => __('Learning journal'),
                'description' => __('Dated notes on what was learnt and what comes next. Turn on approval to keep entries private until you approve them.'),
                'fields' => [
                    self::field('date', __('Date'), required: true),
                    self::field('text', __('Topic'), required: true),
                    self::field('textarea', __('What I learnt'), required: true),
                    self::field('radio', __('How sure I feel'), choices: [__('Not sure yet'), __('Fairly sure'), __('Very sure')]),
                ],
            ],
            'sources' => [
                'label' => __('Useful sources'),
                'description' => __('A shared list of books, articles, videos and websites.'),
                'fields' => [
                    self::field('text', __('Name'), required: true),
                    self::field('menu', __('Kind'), required: true, choices: [__('Book'), __('Article'), __('Video'), __('Website'), __('Other')]),
                    self::field('url', __('Address')),
                    self::field('textarea', __('Why it helps')),
                ],
            ],
            'projects' => [
                'label' => __('Project ideas'),
                'description' => __('Proposals with a goal, the people involved and a document.'),
                'fields' => [
                    self::field('text', __('Project name'), required: true),
                    self::field('textarea', __('Goal'), required: true),
                    self::field('text', __('Who works on it')),
                    self::field('date', __('Finished by')),
                    self::field('file', __('Plan')),
                ],
            ],
        ];
    }

    public static function toJson(Activity $activity): string
    {
        $set = $activity->recordSet;

        return json_encode([
            'format' => self::FORMAT,
            'fields' => $set->fields->map->only('type', 'name', 'description', 'is_required', 'choices')->all(),
            ...$set->only('list_template', 'single_template'),
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    }

    /** @return array<string, mixed> */
    public static function fromJson(string $json): array
    {
        $preset = json_decode($json, true, 10);

        if (! is_array($preset) || ($preset['format'] ?? null) !== self::FORMAT) {
            throw ValidationException::withMessages(['preset' => __('This is not a preset file saved from a Noodle Database.')]);
        }

        array_walk_recursive($preset, fn (&$value) => $value = is_string($value) ? Text::clean($value) : $value);

        return $preset;
    }

    /**
     * Adds the fields that are missing. Fields with the same name, and all entries, stay as they are.
     *
     * @param  array<string, mixed>  $preset
     * @return int the number of new fields
     */
    public static function apply(Activity $activity, array $preset): int
    {
        try {
            $valid = Validator::make($preset, [
                'fields' => ['required', 'array', 'list', 'max:'.Fields::MOST],
                'fields.*' => ['array'],
                'list_template' => ['nullable', 'string', 'max:20000'],
                'single_template' => ['nullable', 'string', 'max:20000'],
            ])->validate();
            $fields = array_map(Fields::definition(...), $valid['fields']);
        } catch (ValidationException $e) {
            throw ValidationException::withMessages(['preset' => __('The preset cannot be used: :problem', ['problem' => $e->getMessage()])]);
        }

        return DB::transaction(function () use ($activity, $fields, $valid) {
            $set = RecordSet::lockForUpdate()->findOrFail($activity->id);
            $names = $set->fields->map(fn (RecordField $field) => Str::lower($field->name))->all();
            $new = collect($fields)->unique(fn (array $field) => Str::lower($field['name']))
                ->reject(fn (array $field) => in_array(Str::lower($field['name']), $names, true))->values();

            if (count($names) + $new->count() > Fields::MOST) {
                throw ValidationException::withMessages(['preset' => __('A database can have at most :number fields.', ['number' => Fields::MOST])]);
            }

            $position = (int) $set->fields->max('position');
            $new->each(fn (array $field, int $index) => $set->fields()->create([...$field, 'position' => $position + $index + 1]));
            $set->update(array_filter(['list_template' => $valid['list_template'] ?? null, 'single_template' => $valid['single_template'] ?? null]));

            return $new->count();
        });
    }

    /**
     * @param  list<string>|null  $choices
     * @return array<string, mixed>
     */
    private static function field(string $type, string $name, bool $required = false, ?array $choices = null): array
    {
        return ['type' => $type, 'name' => $name, 'is_required' => $required, 'choices' => $choices];
    }
}
