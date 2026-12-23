<?php

namespace App\Quizzes;

use Illuminate\Support\Str;

/**
 * Marks one answer against its snapshot. Works on plain arrays, so attempts, previews and reports share it.
 *
 * $question is safe to show while answering: type, prompt and, by type:
 * - single_choice, multiple_choice, true_false: options [['id', 'text']], numbering, instructions
 * - matching:              stems [['id', 'text']], options [['id', 'text']]
 * - numeric:               unit_input 'text'|'select', units ['m', 'cm']
 * - essay:                 format 'editor'|'editor_files'|'plain'|'monospaced'|'none', lines, required, template,
 *                          attachments (-1 = no limit), attachments_required, file_types, max_file_mb
 * - gap_select, cloze:     prompt holds [[1]], [[2]]; gaps [['id' => '1', 'kind' => 'select'|'radio'|'checks'|'text'|'number', 'options' => [...]]]
 * - ordering:              items [['id', 'text']]
 * - description:           nothing. It has no answer and no mark.
 *
 * $key never reaches the browser before review. All types: explanation, hints [['text', 'clear', 'count']], penalty (percent),
 * combined ['correct', 'partial', 'incorrect'], show_count. By type:
 * - choices:      fractions [id => percent], feedback [id => text], correct [ids]. With correct alone it is all or nothing.
 * - short_answer: answers [['text', 'fraction', 'feedback']], case_sensitive; or accepted ['Paris']
 * - numeric:      answers [['value', 'tolerance', 'fraction', 'feedback']], units [['name', 'multiplier']], unit_mode, unit_penalty; or value, tolerance
 * - matching:     pairs [stem id => option id]
 * - gap_select, cloze: gaps [gap id => the key of a small question, with 'type' and 'weight']
 * - ordering:     order [ids]
 *
 * Response shape, by question type:
 * - choices:                      ['selected' => ['a1', ...]] (option ids)
 * - short_answer, numeric, essay: ['text' => '...'], numeric also 'unit', essay also 'files' => [['id', 'name', 'size']]
 * - matching:                     ['pairs' => [stem id => option id]]
 * - gap_select, cloze:            ['gaps' => [gap id => string or list of option ids]]
 * - ordering:                     ['order' => [item ids]]
 * - unanswered: null, or all of these empty
 */
class AnswerMarker
{
    public const CHOICES = ['single_choice', 'multiple_choice', 'true_false'];

    /**
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $key
     * @param  array<string, mixed>|null  $response
     * @return float|null null = a person has to mark it
     */
    public static function mark(array $question, ?array $key, float $max, ?array $response): ?float
    {
        $fraction = self::fraction($question, $key, $response);

        // As many decimals as the column keeps. Rounding to 2 here would change the total of 3 thirds.
        return $fraction === null ? null : round($fraction * $max, 5);
    }

    /**
     * The share of the mark this answer earns, 0 to 1.
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $key
     * @param  array<string, mixed>|null  $response
     */
    public static function fraction(array $question, ?array $key, ?array $response): ?float
    {
        $type = $question['type'] ?? null;

        if (self::isBlank($response) || $type === 'description') {
            return 0.0;
        }

        $share = match ($type) {
            'single_choice', 'multiple_choice', 'true_false' => self::choices($key, $response, $type === 'multiple_choice'),
            'short_answer' => isset($key['answers']) || isset($key['accepted'])
                ? (self::matchingWords($key, self::text($response))['fraction'] ?? 0) / 100
                : null,
            'numeric' => isset($key['answers']) || isset($key['value']) ? self::number($key, $response) : null,
            'matching' => self::share($key['pairs'] ?? [], $response['pairs'] ?? []),
            'ordering' => self::share($key['order'] ?? [], $response['order'] ?? []),
            'gap_select', 'cloze' => self::gaps($question, $key, $response),
            default => null,
        };

        // Three times 33.33333% is meant to be everything.
        return $share === null ? null : (abs($share - 1) < 0.001 ? 1.0 : (float) max(0, min(1, $share)));
    }

    /** @param  array<string, mixed>|null  $response */
    public static function isBlank(?array $response): bool
    {
        $given = fn (mixed $value) => is_array($value) ? $value !== [] : (is_scalar($value) && Str::squish((string) $value) !== '');

        return ! $given($response['text'] ?? null)
            && ! $given($response['selected'] ?? [])
            && ! $given($response['order'] ?? [])
            && ! $given($response['files'] ?? [])
            && array_filter((array) ($response['pairs'] ?? []), $given) === []
            && array_filter((array) ($response['gaps'] ?? []), $given) === [];
    }

    /**
     * correct, partial, incorrect, unanswered, needs_marking or information
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $response
     */
    public static function state(array $question, ?float $fraction, ?array $response): string
    {
        return match (true) {
            ($question['type'] ?? null) === 'description' => 'information',
            self::isBlank($response) => 'unanswered',
            $fraction === null => 'needs_marking',
            $fraction >= 1 => 'correct',
            $fraction > 0 => 'partial',
            default => 'incorrect',
        };
    }

    /**
     * Feedback for what this student answered: the text of each picked or matched answer, then the message for the result.
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $key
     * @param  array<string, mixed>|null  $response
     * @return list<string>
     */
    public static function feedback(array $question, ?array $key, ?array $response): array
    {
        if (self::isBlank($response)) {
            return [];
        }

        $texts = match ($question['type'] ?? null) {
            'single_choice', 'multiple_choice', 'true_false' => array_map(
                fn (string $id) => $key['feedback'][$id] ?? null, self::selected($response)),
            'short_answer' => [self::matchingWords($key ?? [], self::text($response))['feedback'] ?? null],
            'numeric' => [self::matchingNumber($key ?? [], $response)[0]['feedback'] ?? null],
            default => [],
        };

        $state = self::state($question, self::fraction($question, $key, $response), $response);
        $texts[] = $key['combined'][$state] ?? null;

        if (($key['show_count'] ?? false) && $state === 'partial') {
            $texts[] = trans_choice('You have :count right answer.|You have :count right answers.', self::countRight($question, $key, $response));
        }

        return array_values(array_filter($texts, filled(...)));
    }

    /**
     * How many parts of the answer are right.
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $key
     * @param  array<string, mixed>|null  $response
     */
    public static function countRight(array $question, ?array $key, ?array $response): int
    {
        return match ($question['type'] ?? null) {
            'multiple_choice' => count(array_intersect($key['correct'] ?? [], self::selected($response))),
            'matching' => self::countSame($key['pairs'] ?? [], $response['pairs'] ?? []),
            'ordering' => self::countSame($key['order'] ?? [], $response['order'] ?? []),
            'gap_select', 'cloze' => count(array_filter(
                $question['gaps'] ?? [],
                fn (array $gap) => self::gap($gap, $key['gaps'][$gap['id']] ?? [], $response['gaps'][$gap['id']] ?? null) >= 1,
            )),
            default => (int) (self::fraction($question, $key, $response) >= 1),
        };
    }

    /**
     * The share one gap earns.
     *
     * @param  array<string, mixed>  $gap  from $question['gaps']
     * @param  array<string, mixed>  $key  from $key['gaps']
     */
    public static function gap(array $gap, array $key, mixed $value): float
    {
        $response = in_array($gap['kind'], ['text', 'number'], true)
            ? ['text' => is_scalar($value) ? (string) $value : '']
            : ['selected' => array_values(array_filter((array) $value, filled(...)))];

        return self::fraction(['type' => $key['type'] ?? 'single_choice'], $key, $response) ?? 0.0;
    }

    /**
     * What the student answered, as one line of plain text. Empty when unanswered.
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $response
     */
    public static function describe(array $question, ?array $response): string
    {
        if (self::isBlank($response)) {
            return '';
        }

        return match ($question['type'] ?? null) {
            'single_choice', 'multiple_choice', 'true_false' => implode('; ', array_intersect_key(self::texts($question['options'] ?? []), array_flip(self::selected($response)))),
            'matching' => self::pairs($question, $response['pairs'] ?? []),
            'ordering' => self::order($question, $response['order'] ?? []),
            'gap_select', 'cloze' => implode('; ', array_map(
                fn (array $gap) => $gap['id'].': '.self::gapText($gap, $response['gaps'][$gap['id']] ?? ''), $question['gaps'] ?? [])),
            'essay' => trim(self::text($response).(($response['files'] ?? []) ? ' ['.implode(', ', array_column($response['files'], 'name')).']' : '')),
            default => trim(self::text($response).' '.($response['unit'] ?? '')),
        };
    }

    /**
     * The right answer, as one line of plain text. Empty when a person marks the question.
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $key
     */
    public static function rightAnswer(array $question, ?array $key): string
    {
        $best = fn (array $answers) => collect($answers)->sortByDesc('fraction')->first() ?? [];

        return match ($question['type'] ?? null) {
            'single_choice', 'multiple_choice', 'true_false' => implode('; ', array_intersect_key(self::texts($question['options'] ?? []), array_flip($key['correct'] ?? []))),
            'short_answer' => isset($key['answers']) ? (string) ($best($key['answers'])['text'] ?? '') : implode(', ', $key['accepted'] ?? []),
            'numeric' => trim(($best($key['answers'] ?? [['value' => $key['value'] ?? '', 'fraction' => 100]])['value'] ?? '').' '.($key['units'][0]['name'] ?? '')),
            'matching' => self::pairs($question, $key['pairs'] ?? []),
            'ordering' => self::order($question, $key['order'] ?? []),
            'gap_select', 'cloze' => implode('; ', array_map(function (array $gap) use ($key) {
                $part = $key['gaps'][$gap['id']] ?? [];

                return $gap['id'].': '.self::rightAnswer(['type' => $part['type'] ?? 'single_choice', 'options' => $gap['options'] ?? []], $part);
            }, $question['gaps'] ?? [])),
            default => '',
        };
    }

    /**
     * A response that earns the full mark, to fill in a preview. Null when a person marks the question.
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $key
     * @return array<string, mixed>|null
     */
    public static function rightResponse(array $question, ?array $key): ?array
    {
        return match ($question['type'] ?? null) {
            'single_choice', 'multiple_choice', 'true_false' => ['selected' => $key['correct'] ?? []],
            'short_answer' => ['text' => isset($key['answers']) ? self::rightAnswer($question, $key) : ($key['accepted'][0] ?? '')],
            'numeric' => ($question['unit_input'] ?? '') === 'select'
                ? ['text' => self::rightAnswer($question, ['units' => []] + $key), 'unit' => $key['units'][0]['name'] ?? '']
                : ['text' => self::rightAnswer($question, $key)],
            'matching' => ['pairs' => $key['pairs'] ?? []],
            'ordering' => ['order' => $key['order'] ?? []],
            'gap_select', 'cloze' => ['gaps' => collect($question['gaps'] ?? [])->mapWithKeys(function (array $gap) use ($key) {
                $part = $key['gaps'][$gap['id']] ?? [];
                $right = self::rightResponse(['type' => $part['type'] ?? 'single_choice'], $part);

                return [$gap['id'] => $right['text'] ?? ($gap['kind'] === 'checks' ? $right['selected'] : (string) (self::best($part) ?? ''))];
            })->all()],
            default => null,
        };
    }

    /**
     * The right parts of an answer, for a hint that clears the rest. Null when nothing is left.
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $key
     * @param  array<string, mixed>|null  $response
     * @return array<string, mixed>|null
     */
    public static function keepRight(array $question, ?array $key, ?array $response): ?array
    {
        $kept = match ($question['type'] ?? null) {
            'multiple_choice' => ['selected' => array_values(array_intersect(self::selected($response), $key['correct'] ?? []))],
            'matching' => ['pairs' => array_intersect_assoc($response['pairs'] ?? [], $key['pairs'] ?? [])],
            'gap_select', 'cloze' => ['gaps' => array_filter(
                $response['gaps'] ?? [],
                fn ($value, $id) => ($gap = array_column($question['gaps'], null, 'id')[$id] ?? null) && self::gap($gap, $key['gaps'][$id] ?? [], $value) >= 1,
                ARRAY_FILTER_USE_BOTH,
            )],
            default => null,
        };

        return self::isBlank($kept) ? null : $kept;
    }

    /**
     * The id of the choice worth most.
     *
     * @param  array<string, mixed>  $key
     */
    private static function best(array $key): ?string
    {
        $fractions = $key['fractions'] ?? [];
        arsort($fractions);

        return array_key_first($fractions) ?? $key['correct'][0] ?? null;
    }

    /**
     * @param  array<string, mixed>|null  $key
     * @param  array<string, mixed>|null  $response
     */
    private static function choices(?array $key, ?array $response, bool $many): ?float
    {
        $selected = self::selected($response);

        if (! isset($key['fractions'])) {
            return isset($key['correct']) ? (float) self::sameSet($key['correct'], $selected) : null;
        }

        return array_sum(array_intersect_key($key['fractions'], array_flip($many ? $selected : array_slice($selected, 0, 1)))) / 100;
    }

    /** @param  array<array-key, mixed>  $right */
    private static function share(array $right, mixed $given): ?float
    {
        return $right === [] ? null : self::countSame($right, $given) / count($right);
    }

    /** @param  array<array-key, mixed>  $right */
    private static function countSame(array $right, mixed $given): int
    {
        return count(array_filter(
            $right, fn ($value, $place) => is_array($given) && ($given[$place] ?? null) === $value, ARRAY_FILTER_USE_BOTH,
        ));
    }

    /**
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $key
     * @param  array<string, mixed>|null  $response
     */
    private static function gaps(array $question, ?array $key, ?array $response): ?float
    {
        $earned = $total = 0;

        foreach ($question['gaps'] ?? [] as $gap) {
            $part = $key['gaps'][$gap['id']] ?? [];
            $weight = $part['weight'] ?? 1;
            $total += $weight;
            $earned += $weight * self::gap($gap, $part, $response['gaps'][$gap['id']] ?? null);
        }

        return $total > 0 ? $earned / $total : null;
    }

    /**
     * The first accepted answer that fits.
     *
     * @param  array<string, mixed>  $key
     * @return array<string, mixed>|null
     */
    private static function matchingWords(array $key, string $text): ?array
    {
        $answers = $key['answers'] ?? array_map(fn (string $text) => ['text' => $text, 'fraction' => 100], $key['accepted'] ?? []);
        $flags = ($key['case_sensitive'] ?? false) ? 'us' : 'ius';
        $text = Str::squish($text);

        foreach ($answers as $answer) {
            // * stands for anything, \* for a real asterisk.
            $pattern = strtr(preg_quote(Str::squish($answer['text']), '/'), ['\\\\\\*' => '\\*', '\\*' => '.*']);

            if (preg_match("/^{$pattern}$/{$flags}", $text) === 1) {
                return $answer;
            }
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $key
     * @param  array<string, mixed>|null  $response
     */
    private static function number(array $key, ?array $response): float
    {
        [$answer, $unitRight] = self::matchingNumber($key, $response);
        $fraction = ($answer['fraction'] ?? 0) / 100;

        return $unitRight ? $fraction : max(0, $fraction - (float) ($key['unit_penalty'] ?? 0));
    }

    /**
     * @param  array<string, mixed>  $key
     * @param  array<string, mixed>|null  $response
     * @return array{0: array<string, mixed>|null, 1: bool} the first answer that fits, and whether the unit was right
     */
    private static function matchingNumber(array $key, ?array $response): array
    {
        $answers = $key['answers'] ?? [['value' => $key['value'] ?? null, 'tolerance' => $key['tolerance'] ?? 0, 'fraction' => 100]];
        $text = trim(self::text($response));
        $unitRight = true;
        $multiplier = 1.0;

        if (($key['unit_mode'] ?? 'none') !== 'none') {
            $unit = trim((string) ($response['unit'] ?? ''));

            if ($unit === '' && preg_match('/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(.*)$/iu', $text, $parts)) {
                [, $text, $unit] = $parts;
            }

            $known = collect($key['units'] ?? [])->first(fn (array $known) => $known['name'] === $unit);
            $unitRight = $known !== null || ($unit === '' && $key['unit_mode'] === 'optional');
            $multiplier = (float) ($known['multiplier'] ?? 1) ?: 1.0;
        }

        if (! is_numeric($text) || ! is_finite($given = (float) $text / $multiplier)) {
            return [null, $unitRight];
        }

        foreach ($answers as $answer) {
            if (is_numeric($answer['value'] ?? null) && self::withinTolerance($given, (float) $answer['value'], (float) ($answer['tolerance'] ?? 0))) {
                return [$answer, $unitRight];
            }
        }

        return [null, $unitRight];
    }

    /** @param  array<string, mixed>|null  $response */
    private static function text(?array $response): string
    {
        return is_scalar($response['text'] ?? null) ? (string) $response['text'] : '';
    }

    /**
     * @param  array<string, mixed>|null  $response
     * @return list<string>
     */
    private static function selected(?array $response): array
    {
        return array_values(array_unique(array_filter((array) ($response['selected'] ?? []), is_string(...))));
    }

    /**
     * @param  array<int, string>  $correct
     * @param  array<int, string>  $selected
     */
    private static function sameSet(array $correct, array $selected): bool
    {
        return $correct !== []
            && array_diff($correct, $selected) === []
            && array_diff($selected, $correct) === [];
    }

    private static function withinTolerance(float $given, float $value, float $tolerance): bool
    {
        // 3.15 is within 0.01 of 3.14, but floats say the gap is slightly more.
        $rounding = 4 * PHP_FLOAT_EPSILON * max(1, abs($value), abs($given));

        return abs($given - $value) <= $tolerance + $rounding;
    }

    /**
     * @param  list<array{id: string, text: string}>  $options
     * @return array<string, string> text by id
     */
    private static function texts(array $options): array
    {
        return array_column($options, 'text', 'id');
    }

    /** @param  array<string, mixed>  $question */
    private static function pairs(array $question, mixed $pairs): string
    {
        $options = self::texts($question['options'] ?? []);

        return implode('; ', array_map(
            fn (array $stem) => Str::squish($stem['text']).' -> '.($options[is_array($pairs) ? ($pairs[$stem['id']] ?? '') : ''] ?? ''),
            $question['stems'] ?? [],
        ));
    }

    /** @param  array<string, mixed>  $question */
    private static function order(array $question, mixed $order): string
    {
        $items = self::texts($question['items'] ?? []);

        return implode(' > ', array_map(fn ($id) => $items[$id] ?? '', (array) $order));
    }

    /** @param  array<string, mixed>  $gap */
    private static function gapText(array $gap, mixed $value): string
    {
        return in_array($gap['kind'], ['text', 'number'], true)
            ? (is_scalar($value) ? (string) $value : '')
            : implode(', ', array_intersect_key(self::texts($gap['options'] ?? []), array_flip(array_filter((array) $value, is_string(...)))));
    }
}
