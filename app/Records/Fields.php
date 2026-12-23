<?php

namespace App\Records;

use App\Models\Record;
use App\Models\RecordField;
use Closure;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/** What each type of field accepts, stores and shows. A new type needs a line in types() and in the two Blade parts. */
final class Fields
{
    public const MOST = 50;

    /** Types where the teacher writes the list of choices. */
    public const CHOICES = ['menu', 'radio', 'multiselect', 'checkbox'];

    /** Types with several answers, stored as JSON. */
    public const SEVERAL = ['multiselect', 'checkbox'];

    public const FILES = ['picture', 'file'];

    /** Short enough for a database number, so sorting never fails. */
    public const NUMBER = '/^-?\d{1,15}(\.\d{1,8})?$/';

    /** @return array<string, array{label: string, icon: string}> */
    public static function types(): array
    {
        return [
            'text' => ['label' => __('Short text'), 'icon' => 'bars-2'],
            'textarea' => ['label' => __('Text area'), 'icon' => 'document-text'],
            'number' => ['label' => __('Number'), 'icon' => 'hashtag'],
            'date' => ['label' => __('Date'), 'icon' => 'calendar'],
            'menu' => ['label' => __('Dropdown menu'), 'icon' => 'queue-list'],
            'radio' => ['label' => __('Radio buttons'), 'icon' => 'list-bullet'],
            'multiselect' => ['label' => __('Multiple selection menu'), 'icon' => 'numbered-list'],
            'checkbox' => ['label' => __('Checkboxes'), 'icon' => 'check-circle'],
            'url' => ['label' => __('Web address'), 'icon' => 'link'],
            'picture' => ['label' => __('Picture'), 'icon' => 'photo'],
            'file' => ['label' => __('File'), 'icon' => 'paper-clip'],
            'location' => ['label' => __('Latitude and longitude'), 'icon' => 'map-pin'],
        ];
    }

    /** The name of the field in a form. Never a bare number: the browser would turn the list into an array with gaps. */
    public static function key(RecordField $field): string
    {
        return "f{$field->id}";
    }

    /**
     * Checks the description of one field, typed by a teacher or read from a preset file.
     *
     * @param  array<string, mixed>  $input
     * @return array{type: string, name: string, description: ?string, is_required: bool, choices: ?list<string>}
     */
    public static function definition(array $input): array
    {
        $listed = in_array($input['type'] ?? null, self::CHOICES, true);

        $valid = Validator::make($input, [
            'type' => ['required', 'string', Rule::in(array_keys(self::types()))],
            'name' => ['required', 'string', 'max:100', 'not_regex:/[\[\]]/'],
            'description' => ['nullable', 'string', 'max:255'],
            'is_required' => ['boolean'],
            'choices' => $listed ? ['bail', 'required', 'array', 'max:100', self::checkChoices(...)] : ['nullable'],
        ], [
            'name.not_regex' => __('A field name cannot contain square brackets.'),
            'choices.required' => __('Write at least one choice.'),
        ])->validate();

        return [
            'type' => $valid['type'],
            'name' => trim($valid['name']),
            'description' => ($valid['description'] ?? null) ?: null,
            'is_required' => (bool) ($valid['is_required'] ?? false),
            'choices' => $listed ? array_values(array_map(trim(...), $valid['choices'])) : null,
        ];
    }

    /**
     * Rules for the answers on the entry form, except files.
     *
     * @param  Collection<int, RecordField>  $fields
     * @return array<string, list<mixed>>
     */
    public static function rules(Collection $fields, string $prefix = 'values.'): array
    {
        $rules = [];

        foreach ($fields->whereNotIn('type', self::FILES) as $field) {
            $key = $prefix.self::key($field);
            $rules[$key] = ['bail', $field->is_required ? 'required' : 'nullable', ...match ($field->type) {
                'textarea' => ['string', 'max:20000'],
                'number' => ['regex:'.self::NUMBER],
                'date' => ['string', 'date_format:Y-m-d'],
                'menu', 'radio' => ['string', Rule::in($field->choices)],
                'multiselect', 'checkbox' => ['array', 'max:100'],
                'url' => ['string', 'max:2000', 'url:http,https'],
                'location' => ['string', self::checkLocation(...)],
                default => ['string', 'max:1000'],
            }];

            if (in_array($field->type, self::SEVERAL, true)) {
                $rules["$key.*"] = ['string', Rule::in($field->choices)];
            }
        }

        return $rules;
    }

    /** @return array<string, string> */
    public static function messages(): array
    {
        return ['regex' => __('Write :attribute as a number, for example 12 or 3.5.')];
    }

    /**
     * @param  Collection<int, RecordField>  $fields
     * @return array<string, string>
     */
    public static function names(Collection $fields, string $prefix = 'values.'): array
    {
        return $fields->flatMap(fn (RecordField $field) => [
            $prefix.self::key($field) => $field->name,
            $prefix.self::key($field).'.*' => $field->name,
        ])->all();
    }

    /** A checked answer as it is stored, or null when there is none. */
    public static function store(RecordField $field, mixed $input): ?string
    {
        if (is_array($input)) {
            // In the teacher's order, each choice once.
            $input = array_values(array_intersect($field->choices ?? [], $input));

            return $input === [] ? null : json_encode($input, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }

        $input = trim((string) $input);

        return match (true) {
            $input === '' => null,
            $field->type === 'number' => self::number($input),
            $field->type === 'location' => implode(', ', array_map(self::number(...), array_map(trim(...), explode(',', $input)))),
            default => $input,
        };
    }

    /** A stored answer as the entry form wants it. */
    public static function input(RecordField $field, ?string $value): mixed
    {
        return in_array($field->type, self::SEVERAL, true) ? self::several($value) : (string) $value;
    }

    /** @return list<string> whatever a changed backup may have stored */
    public static function several(?string $value): array
    {
        $list = json_decode($value ?? '', true);

        return is_array($list) ? array_values(array_filter($list, is_string(...))) : [];
    }

    /** One cell of a spreadsheet. */
    public static function toText(RecordField $field, ?string $value, Record $record): string
    {
        return match (true) {
            $value === null => '',
            in_array($field->type, self::SEVERAL, true) => implode(' | ', self::several($value)),
            in_array($field->type, self::FILES, true) => (string) $record->files->find((int) $value)?->name,
            default => $value,
        };
    }

    /** The other way round: a cell as the entry form would send it. */
    public static function fromText(RecordField $field, string $cell): mixed
    {
        return in_array($field->type, self::SEVERAL, true)
            ? array_values(array_filter(array_map(trim(...), explode('|', $cell)), fn (string $choice) => $choice !== ''))
            : trim($cell);
    }

    public static function date(string $value): string
    {
        return Date::createFromFormat('!Y-m-d', $value)->format('j M Y');
    }

    /** 007.50 and 7.5 are the same number, so they are stored the same. */
    private static function number(string $input): string
    {
        $sign = str_starts_with($input, '-') ? '-' : '';
        [$whole, $part] = explode('.', ltrim($input, '-').'.');
        $number = rtrim((ltrim($whole, '0') ?: '0').'.'.rtrim($part, '0'), '.');

        return $number === '0' ? '0' : $sign.$number;
    }

    private static function checkLocation(string $attribute, mixed $value, Closure $fail): void
    {
        $parts = array_map(trim(...), explode(',', (string) $value));

        if (count($parts) !== 2
            || ! Str::of($parts[0])->isMatch('/^-?\d{1,2}(\.\d{1,8})?$/') || abs((float) $parts[0]) > 90
            || ! Str::of($parts[1])->isMatch('/^-?\d{1,3}(\.\d{1,8})?$/') || abs((float) $parts[1]) > 180) {
            $fail(__('Write :attribute as latitude, longitude, for example 51.5074, -0.1278.'));
        }
    }

    /** @param  array<mixed>  $choices */
    private static function checkChoices(string $attribute, array $choices, Closure $fail): void
    {
        foreach ($choices as $choice) {
            if (! is_string($choice) || trim($choice) === '' || mb_strlen($choice) > 200 || str_contains($choice, '|')) {
                $fail(__('Each choice needs 1 to 200 characters and cannot contain the | sign.'));

                return;
            }
        }

        if (count(array_unique(array_map(fn (string $choice) => Str::lower(trim($choice)), $choices))) < count($choices)) {
            $fail(__('Write each choice only once.'));
        }
    }
}
