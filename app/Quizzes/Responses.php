<?php

namespace App\Quizzes;

use Illuminate\Support\HtmlString;
use InvalidArgumentException;

/** Between what the browser sends for a question and the response AnswerMarker reads. */
class Responses
{
    private const LONGEST = ['short_answer' => 255, 'numeric' => 50, 'essay' => 50000];

    private const LONGEST_GAP = 255;

    /**
     * The value for the form field of this question.
     *
     * @param  array<string, mixed>  $question
     * @param  array<string, mixed>|null  $response
     * @return string|array<array-key, mixed>|null
     */
    public static function toInput(array $question, ?array $response): string|array|null
    {
        $menus = fn (array $ids, array $given) => array_map(strval(...), array_replace(array_fill_keys($ids, ''), $given));

        return match ($question['type']) {
            'single_choice', 'true_false' => $response['selected'][0] ?? null,
            'multiple_choice' => $response['selected'] ?? [],
            'numeric' => ($question['unit_input'] ?? '') === 'select'
                ? ['text' => $response['text'] ?? '', 'unit' => $response['unit'] ?? '']
                : ($response['text'] ?? ''),
            'matching' => $menus(array_column($question['stems'], 'id'), $response['pairs'] ?? []),
            'gap_select', 'cloze' => array_combine(
                array_column($question['gaps'], 'id'),
                array_map(fn (array $gap) => $response['gaps'][$gap['id']] ?? ($gap['kind'] === 'checks' ? [] : ''), $question['gaps']),
            ),
            'ordering' => $response['order'] ?? [],
            'essay' => $response['text'] ?? $question['template'] ?? '',
            'description' => null,
            default => $response['text'] ?? '',
        };
    }

    /**
     * Checks and cleans what the browser sent. Anything the question never offered is dropped.
     *
     * @param  array<string, mixed>  $question
     * @return array<string, mixed>|null null = unanswered
     *
     * @throws InvalidArgumentException with a message for the student when the answer cannot be saved
     */
    public static function fromInput(array $question, mixed $input): ?array
    {
        $response = match ($question['type']) {
            'single_choice', 'true_false' => ['selected' => array_slice(self::offered($question['options'], $input), 0, 1)],
            'multiple_choice' => ['selected' => self::offered($question['options'], $input)],
            'numeric' => self::numeric($question, $input),
            'matching' => ['pairs' => self::menus(array_column($question['stems'], 'id'), array_column($question['options'], 'id'), $input)],
            'gap_select', 'cloze' => ['gaps' => self::gaps($question['gaps'], $input)],
            'ordering' => ['order' => self::order(array_column($question['items'], 'id'), $input)],
            'description' => null,
            'essay' => ['text' => ($question['format'] ?? '') === 'none' ? '' : self::text($input, self::LONGEST['essay'])],
            default => ['text' => self::text($input, self::LONGEST[$question['type']])],
        };

        // The starting text of an essay is not an answer.
        $untouched = $question['type'] === 'essay' && $response['text'] === trim($question['template'] ?? '');

        return $untouched || AnswerMarker::isBlank($response) ? null : $response;
    }

    /**
     * The prompt with something in place of each [[1]]. Only text is searched, so a link or an image cannot be broken open.
     *
     * @param  callable(string): string  $fill  gap id to ready-made, escaped HTML
     */
    public static function fillGaps(HtmlString|string $html, callable $fill): HtmlString
    {
        return new HtmlString(preg_replace_callback(
            '/<[^>]*>(*SKIP)(*FAIL)|\[\[(\d+)\]\]/', fn (array $match) => $fill($match[1]), (string) $html));
    }

    /**
     * @param  list<array{id: string, text: string}>  $options
     * @return list<string> in the order shown
     */
    private static function offered(array $options, mixed $input): array
    {
        return array_values(array_intersect(array_column($options, 'id'), array_filter((array) $input, is_string(...))));
    }

    /**
     * @param  array<string, mixed>  $question
     * @return array<string, string>
     */
    private static function numeric(array $question, mixed $input): array
    {
        $units = ($question['unit_input'] ?? '') === 'select';
        $text = self::text($units && is_array($input) ? ($input['text'] ?? '') : $input, self::LONGEST['numeric']);
        $written = isset($question['unit_input']) && ! $units; // the unit is typed after the number

        if ($text !== '' && ! ($written ? preg_match('/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(\s*\D.*)?$/iu', $text) : is_numeric($text))) {
            throw new InvalidArgumentException($written
                ? __('Enter a number, then the unit, such as 3.14 m. This change is not saved.')
                : __('Enter a number, such as 3.14. This change is not saved.'));
        }

        return $units
            ? ['text' => $text, 'unit' => in_array($input['unit'] ?? '', $question['units'], true) ? $input['unit'] : '']
            : ['text' => $text];
    }

    /**
     * @param  list<string>  $places
     * @param  list<string>  $offered
     * @return array<string, string>
     */
    private static function menus(array $places, array $offered, mixed $input): array
    {
        return array_filter(
            is_array($input) ? $input : [],
            fn ($value, $place) => in_array((string) $place, $places, true) && in_array($value, $offered, true),
            ARRAY_FILTER_USE_BOTH,
        );
    }

    /**
     * @param  list<array<string, mixed>>  $gaps
     * @return array<string, string|list<string>>
     */
    private static function gaps(array $gaps, mixed $input): array
    {
        $clean = [];

        foreach ($gaps as $gap) {
            $value = is_array($input) ? ($input[$gap['id']] ?? '') : '';

            $clean[$gap['id']] = match ($gap['kind']) {
                'text', 'number' => self::text($value, self::LONGEST_GAP),
                'checks' => self::offered($gap['options'], $value),
                default => self::offered($gap['options'], $value)[0] ?? '',
            };
        }

        return array_filter($clean, fn (string|array $value) => $value !== '' && $value !== []);
    }

    /**
     * @param  list<string>  $items
     * @return list<string> every item once, or nothing
     */
    private static function order(array $items, mixed $input): array
    {
        $order = array_values(array_filter((array) $input, is_string(...)));

        return count($order) === count($items) && array_diff($items, $order) === [] ? $order : [];
    }

    private static function text(mixed $input, int $longest): string
    {
        $text = is_scalar($input) ? trim((string) $input) : '';

        if (mb_strlen($text) > $longest) {
            throw new InvalidArgumentException(__('Use :max characters or fewer. This change is not saved.', ['max' => number_format($longest)]));
        }

        return $text;
    }
}
