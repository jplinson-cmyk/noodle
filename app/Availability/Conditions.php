<?php

namespace App\Availability;

use App\Models\Course;
use App\Support\LocalTime;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * The stored form of "Restrict access". A set is
 * {must: bool, match: all|any, show: bool, conditions: [...]} and each condition has a type,
 * its own fields and, at the top level, its own show (the eye).
 */
final class Conditions
{
    public const array STATES = ['complete', 'incomplete', 'passed', 'failed'];

    public const array PROFILE_FIELDS = ['name', 'email', 'city', 'country', 'timezone'];

    public const array OPERATORS = ['contains', 'not_contains', 'equals', 'starts', 'ends', 'empty', 'not_empty'];

    /** Sets inside sets inside the main one. */
    public const int MAX_DEPTH = 2;

    private const int MAX_CONDITIONS = 20;

    /** The empty fields of a new condition. @return array<string, mixed> */
    public static function blank(string $type): array
    {
        return ['type' => $type, 'show' => true] + match ($type) {
            'completion' => ['activity_id' => '', 'state' => 'complete'],
            'date' => ['direction' => 'from', 'at' => substr(LocalTime::forInput(now()), 0, 10).'T00:00'],
            'grade' => ['item' => '', 'min' => '', 'max' => ''],
            'group' => ['group_id' => ''],
            'grouping' => ['grouping_id' => ''],
            'profile' => ['field' => 'email', 'operator' => 'contains', 'value' => ''],
            'set' => ['must' => true, 'match' => 'all', 'conditions' => []],
        };
    }

    /**
     * "Must match all" and "must not match any" need every condition to go one way, so each has its own eye.
     *
     * @param  array<string, mixed>  $set
     */
    public static function eachHasAnEye(array $set): bool
    {
        return $set['must'] === ($set['match'] === 'all');
    }

    /** @param  array<string, mixed>  $condition */
    public static function holds(array $condition, Facts $facts, bool $not = false): bool
    {
        if (isset($condition['conditions'])) {
            [$any, $not] = self::reading($condition, $not);
            $children = collect($condition['conditions']);
            $holds = fn (array $child): bool => self::holds($child, $facts, $not);

            return $any ? $children->contains($holds) : $children->every($holds);
        }

        $met = self::met($condition, $facts);

        // Something that no longer exists can be neither met nor "not met", so it always keeps people out.
        return $met !== null && $met !== $not;
    }

    /** @param  array<string, mixed>  $condition */
    public static function text(array $condition, Facts $facts, bool $staff, bool $not = false): string
    {
        if (isset($condition['conditions'])) {
            [$any, $not] = self::reading($condition, $not);
            $list = collect($condition['conditions'])->map(fn (array $child) => self::text($child, $facts, $staff, $not));

            return $list->count() === 1 ? $list->first() : ($any
                ? __('one of these is true: :list', ['list' => $list->join('; ', __(' or '))])
                : __('all of these are true: :list', ['list' => $list->join('; ', __(' and '))]));
        }

        return match ($condition['type']) {
            'completion' => self::completionText($condition, $facts, $staff, $not),
            'date' => ($condition['direction'] === 'from') !== $not
                ? __('Available from :date', ['date' => LocalTime::display(Date::parse($condition['at']))])
                : __('Available until :date', ['date' => LocalTime::display(Date::parse($condition['at']))]),
            'grade' => self::gradeText($condition, $facts, $staff, $not),
            'group' => self::memberText($condition['group_id'] === null ? __('any group') : ($facts->groupName($condition['group_id'], $staff) ?? __('(a deleted group)')), $not),
            'grouping' => self::memberText(__('a group in :grouping', ['grouping' => $facts->groupingName($condition['grouping_id']) ?? __('(a deleted grouping)')]), $not),
            'profile' => self::profileText($condition, $not),
        };
    }

    /**
     * What the browser sent, checked and reduced to known fields. Null when there are no conditions.
     *
     * @param  array<array-key, mixed>  $set
     * @return ?array<string, mixed>
     *
     * @throws ValidationException with keys such as availability.conditions.0.at
     */
    public static function clean(Course $course, array $set, ?int $selfId = null): ?array
    {
        $errors = [];
        $clean = self::cleanSet($course, $set, $selfId, 'availability', 0, $errors);

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }

        return $clean['conditions'] === [] ? null : $clean;
    }

    /**
     * Dates for the form are in the person's own time; stored ones are UTC.
     *
     * @param  array<string, mixed>  $set
     * @return array<string, mixed>
     */
    public static function forInput(array $set): array
    {
        $set['conditions'] = array_map(fn (array $condition) => match ($condition['type']) {
            'set' => self::forInput($condition),
            'date' => ['at' => LocalTime::forInput(Date::parse($condition['at']))] + $condition,
            default => array_map(fn ($value) => $value ?? '', $condition),
        }, $set['conditions']);

        return $set;
    }

    /**
     * New ids for a copy in another course. Whatever was not copied becomes null, which keeps people out
     * until a teacher looks at it, because dropping the condition would open the activity to everyone.
     *
     * @param  array<string, mixed>  $set
     * @param  array{activities: array<int, int>, items: array<int, int>, groups: array<int, int>, groupings: array<int, int>}  $ids
     * @return array<string, mixed>
     */
    public static function remap(array $set, array $ids): array
    {
        $set['conditions'] = array_map(fn (array $condition) => match (true) {
            $condition['type'] === 'set' => self::remap($condition, $ids),
            $condition['type'] === 'completion' => ['activity_id' => $ids['activities'][$condition['activity_id']] ?? 0] + $condition,
            $condition['type'] === 'grade' && $condition['item'] !== 'total' => ['item' => $ids['items'][$condition['item']] ?? 0] + $condition,
            $condition['type'] === 'group' && $condition['group_id'] !== null => ['group_id' => $ids['groups'][$condition['group_id']] ?? 0] + $condition,
            $condition['type'] === 'grouping' => ['grouping_id' => $ids['groupings'][$condition['grouping_id']] ?? 0] + $condition,
            default => $condition,
        }, $set['conditions']);

        return $set;
    }

    /**
     * "Not all of a, b" reads as "one of: not a, not b", and "not any" as "all of: not a, not b".
     *
     * @param  array<string, mixed>  $set
     * @return array{bool, bool} whether one is enough, and whether each is turned around
     */
    private static function reading(array $set, bool $not): array
    {
        $not = $not !== ! $set['must'];

        return [($set['match'] === 'any') !== $not, $not];
    }

    /** @param  array<string, mixed>  $c */
    private static function met(array $c, Facts $facts): ?bool
    {
        switch ($c['type']) {
            case 'completion':
                if ($facts->activityTitle($c['activity_id'], true) === null) {
                    return null;
                }

                return match ($c['state']) {
                    'complete' => $facts->completed($c['activity_id']),
                    'incomplete' => ! $facts->completed($c['activity_id']),
                    'passed' => $facts->passed($c['activity_id']) === true,
                    'failed' => $facts->passed($c['activity_id']) === false,
                };
            case 'date':
                return Date::parse($c['at'])->isFuture() === ($c['direction'] === 'until');
            case 'grade':
                if ($c['item'] !== 'total' && $facts->itemTitle($c['item'], true) === null) {
                    return null;
                }

                $percent = $c['item'] === 'total' ? $facts->total() : $facts->percent($c['item']);

                // Rounded, or a third of 30 points would fall just short of a third.
                return $percent !== null
                    && ($c['min'] === null || round($percent, 2) >= $c['min'])
                    && ($c['max'] === null || round($percent, 2) < $c['max']);
            case 'group':
                if ($c['group_id'] === null) {
                    return $facts->groups()->isNotEmpty();
                }

                return $facts->groupName($c['group_id'], true) === null ? null : $facts->groups()->contains($c['group_id']);
            case 'grouping':
                return $facts->groupingName($c['grouping_id']) === null ? null : $facts->inGrouping($c['grouping_id']);
            case 'profile':
                $value = Str::lower($facts->profile($c['field']));
                $wanted = Str::lower((string) $c['value']);

                return match ($c['operator']) {
                    'contains' => str_contains($value, $wanted),
                    'not_contains' => ! str_contains($value, $wanted),
                    'equals' => $value === $wanted,
                    'starts' => str_starts_with($value, $wanted),
                    'ends' => str_ends_with($value, $wanted),
                    'empty' => $value === '',
                    'not_empty' => $value !== '',
                };
        }

        return null;
    }

    /** @param  array<string, mixed>  $c */
    private static function completionText(array $c, Facts $facts, bool $staff, bool $not): string
    {
        $title = ['title' => $facts->activityTitle($c['activity_id'], $staff) ?? __('(a deleted activity)')];

        return match ($c['state']) {
            'complete' => $not ? __('The activity :title is not marked complete', $title) : __('The activity :title is marked complete', $title),
            'incomplete' => $not ? __('The activity :title is marked complete', $title) : __('The activity :title is not marked complete', $title),
            'passed' => $not ? __('You have not passed :title', $title) : __('You have passed :title', $title),
            'failed' => $not ? __('You have not failed :title', $title) : __('You have a mark below the pass mark in :title', $title),
        };
    }

    /** @param  array<string, mixed>  $c */
    private static function gradeText(array $c, Facts $facts, bool $staff, bool $not): string
    {
        $values = [
            'title' => $c['item'] === 'total' ? __('the course total') : ($facts->itemTitle($c['item'], $staff) ?? __('(a deleted grade item)')),
            'min' => $c['min'], 'max' => $c['max'],
        ];

        $text = match (true) {
            $c['min'] !== null && $c['max'] !== null => __('a grade from :min% to under :max% in :title', $values),
            $c['min'] !== null => __('a grade of at least :min% in :title', $values),
            $c['max'] !== null => __('a grade under :max% in :title', $values),
            default => __('a grade in :title', $values),
        };

        return $not ? __('You do not have :grade', ['grade' => $text]) : __('You have :grade', ['grade' => $text]);
    }

    private static function memberText(string $group, bool $not): string
    {
        return $not ? __('You do not belong to :group', ['group' => $group]) : __('You belong to :group', ['group' => $group]);
    }

    /** @param  array<string, mixed>  $c */
    private static function profileText(array $c, bool $not): string
    {
        $text = __(':field :operator :value', [
            'field' => self::fieldLabel($c['field']),
            'operator' => Str::lower(self::operatorLabel($c['operator'])),
            'value' => in_array($c['operator'], ['empty', 'not_empty'], true) ? '' : $c['value'],
        ]);

        return trim($not ? __('This is not true: your :text', ['text' => $text]) : __('Your :text', ['text' => $text]));
    }

    public static function fieldLabel(string $field): string
    {
        return match ($field) {
            'name' => __('name'),
            'email' => __('email address'),
            'city' => __('town or city'),
            'country' => __('country code'),
            'timezone' => __('timezone'),
        };
    }

    public static function operatorLabel(string $operator): string
    {
        return match ($operator) {
            'contains' => __('Contains'),
            'not_contains' => __('Does not contain'),
            'equals' => __('Is equal to'),
            'starts' => __('Starts with'),
            'ends' => __('Ends with'),
            'empty' => __('Is empty'),
            'not_empty' => __('Is not empty'),
        };
    }

    /**
     * @param  array<array-key, mixed>  $set
     * @param  array<string, string>  $errors
     * @return array<string, mixed>
     */
    private static function cleanSet(Course $course, array $set, ?int $selfId, string $path, int $depth, array &$errors): array
    {
        $given = is_array($set['conditions'] ?? null) ? $set['conditions'] : [];

        if (count($given) > self::MAX_CONDITIONS) {
            $errors[$path] = __('Use at most :count restrictions in one set.', ['count' => self::MAX_CONDITIONS]);
            $given = [];
        }

        $clean = [];

        foreach ($given as $index => $condition) {
            $at = "$path.conditions.$index";
            $type = is_array($condition) ? ($condition['type'] ?? null) : null;

            if ($type === 'set' && $depth < self::MAX_DEPTH) {
                $child = self::cleanSet($course, $condition, $selfId, $at, $depth + 1, $errors);

                if ($child['conditions'] === [] && ! isset($errors[$at])) {
                    $errors[$at] = __('Add a restriction to this set or remove it.');
                }

                $clean[] = ['type' => 'set'] + $child;

                continue;
            }

            $rules = is_string($type) ? self::rules($type, $course, $condition, $selfId) : null;

            if ($rules === null) {
                $errors[$at] = __('Choose a restriction from the list.');

                continue;
            }

            $check = Validator::make($condition, $rules, [
                'activity_id.*' => __('Choose an activity.'),
                'item.*' => __('Choose a grade.'),
                'max.gt' => __('The upper limit must be more than the lower one.'),
                'at.*' => __('Enter a date and time.'),
                'group_id.*' => __('Choose a group.'),
                'grouping_id.*' => __('Choose a grouping.'),
                'value.required' => __('Enter a value.'),
            ], ['min' => __('lower limit'), 'max' => __('upper limit')]);

            foreach ($check->errors()->messages() as $field => $messages) {
                $errors["$at.$field"] = $messages[0];
            }

            if ($check->passes()) {
                $clean[] = self::stored($type, $check->validated()) + ['type' => $type, 'show' => self::yes($condition['show'] ?? true)];
            }
        }

        return [
            'must' => self::yes($set['must'] ?? true),
            'match' => ($set['match'] ?? 'all') === 'any' ? 'any' : 'all',
            'show' => self::yes($set['show'] ?? true),
            'conditions' => $clean,
        ];
    }

    private static function yes(mixed $value): bool
    {
        return filter_var($value, FILTER_VALIDATE_BOOL);
    }

    /**
     * Ids are looked up in this course only.
     *
     * @param  array<string, mixed>  $condition
     * @return ?array<string, list<mixed>>
     */
    private static function rules(string $type, Course $course, array $condition, ?int $selfId): ?array
    {
        $here = fn (string $table) => Rule::exists($table, 'id')->where('course_id', $course->id);
        $percent = ['nullable', 'numeric', 'between:0,100'];

        return match ($type) {
            'completion' => [
                'activity_id' => ['required', 'integer', $here('activities')->withoutTrashed()->whereNot('id', $selfId ?? 0)],
                'state' => ['required', Rule::in(self::STATES)],
            ],
            'date' => [
                'direction' => ['required', Rule::in(['from', 'until'])],
                'at' => ['required', 'date_format:Y-m-d\TH:i'],
            ],
            'grade' => [
                'item' => ($condition['item'] ?? null) === 'total' ? ['required'] : ['required', 'integer', $here('grade_items')->withoutTrashed()
                    ->where(fn ($query) => $query->whereNull('activity_id')->orWhere('activity_id', '!=', $selfId ?? 0))],
                'min' => $percent,
                'max' => is_numeric($condition['min'] ?? null) ? [...$percent, 'gt:min'] : $percent,
            ],
            'group' => ['group_id' => ['nullable', 'integer', $here('groups')]],
            'grouping' => ['grouping_id' => ['required', 'integer', $here('groupings')]],
            'profile' => [
                'field' => ['required', Rule::in(self::PROFILE_FIELDS)],
                'operator' => ['required', Rule::in(self::OPERATORS)],
                'value' => in_array($condition['operator'] ?? '', ['empty', 'not_empty'], true) ? ['nullable', 'string', 'max:200'] : ['required', 'string', 'max:200'],
            ],
            default => null,
        };
    }

    /**
     * @param  array<string, mixed>  $valid
     * @return array<string, mixed>
     */
    private static function stored(string $type, array $valid): array
    {
        $number = fn (string $key) => filled($valid[$key] ?? null) ? (float) $valid[$key] : null;

        return match ($type) {
            'completion' => ['activity_id' => (int) $valid['activity_id'], 'state' => $valid['state']],
            'date' => ['direction' => $valid['direction'], 'at' => LocalTime::toUtc($valid['at'])->toIso8601ZuluString()],
            'grade' => ['item' => $valid['item'] === 'total' ? 'total' : (int) $valid['item'], 'min' => $number('min'), 'max' => $number('max')],
            'group' => ['group_id' => filled($valid['group_id'] ?? null) ? (int) $valid['group_id'] : null],
            'grouping' => ['grouping_id' => (int) $valid['grouping_id']],
            'profile' => ['field' => $valid['field'], 'operator' => $valid['operator'], 'value' => (string) ($valid['value'] ?? '')],
        };
    }
}
