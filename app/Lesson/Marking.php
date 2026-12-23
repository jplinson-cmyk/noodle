<?php

namespace App\Lesson;

use App\Models\LessonPage;
use Illuminate\Support\Arr;
use Illuminate\Support\Str;

/** Turns a student's answer into points, feedback and the jump that follows. */
final class Marking
{
    /**
     * What the browser may know about a question: never which answer is right.
     *
     * @param  int  $seed  the attempt, so the order of the choices stays the same while someone thinks
     * @return array{choices: list<array{id: string, text: string}>, several: bool, options: list<string>}
     */
    public static function question(LessonPage $page, int $seed): array
    {
        $choices = array_map(fn (array $row) => Arr::only($row, ['id', 'text']), match ($page->type) {
            'content', 'true_false', 'choice' => $page->answers,
            'matching' => self::pairs($page),
            default => [],
        });

        if ($page->type === 'choice') {
            usort($choices, fn (array $a, array $b) => crc32($seed.$a['id']) <=> crc32($seed.$b['id']));
        }

        return [
            'choices' => $choices,
            'several' => $page->type === 'choice' && $page->allows_several,
            'options' => $page->type === 'matching' ? self::options($page) : [],
        ];
    }

    /**
     * @return ?array{response: array{ids: array<string>, texts: list<string>}, is_correct: ?bool, points: ?float, feedback: ?string, jump: string}
     *                                                                                                                                              null when there is no answer to mark
     */
    public static function mark(LessonPage $page, mixed $given, bool $customScoring): ?array
    {
        $answer = match ($page->type) {
            'true_false', 'choice' => self::choice($page, $given),
            'short_answer', 'numeric' => self::typed($page, $given),
            'matching' => self::matching($page, $given),
            'essay' => self::essay($page, $given),
            default => null,
        };

        if ($answer === null) {
            return null;
        }

        [$response, $row] = $answer;
        $points = (float) ($row['points'] ?? 0);

        return [
            'response' => $response,
            'is_correct' => $page->type === 'essay' ? null : $points > 0,
            'points' => match (true) {
                $page->type === 'essay' => null,
                $customScoring => $points,
                default => $points > 0 ? 1.0 : 0.0,
            },
            'feedback' => ($row['feedback'] ?? '') ?: null,
            'jump' => (string) ($row['jump'] ?? 'this'),
        ];
    }

    /** @return ?array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function choice(LessonPage $page, mixed $given): ?array
    {
        $ids = array_filter(Arr::wrap($given), is_string(...));
        $chosen = array_values(array_filter($page->answers, fn (array $row) => in_array($row['id'], $ids, true)));
        $isRight = fn (array $row) => (float) $row['points'] > 0;

        if ($chosen === [] || (count($chosen) > 1 && ! $page->allows_several)) {
            return null;
        }

        $response = ['ids' => array_column($chosen, 'id'), 'texts' => array_column($chosen, 'text')];

        if (! $page->allows_several) {
            return [$response, $chosen[0]];
        }

        // Every right answer and nothing else. Otherwise the first wrong one decides what the student reads.
        $right = array_values(array_filter($page->answers, $isRight));
        $complete = array_column($right, 'id') === array_column($chosen, 'id');
        $wrong = Arr::first($chosen, fn (array $row) => ! $isRight($row));

        return [$response, match (true) {
            $complete => ['points' => max(array_column($right, 'points'))] + $right[0],
            $wrong !== null => $wrong,
            default => ['feedback' => __('Something is still missing.'), 'points' => 0] + (Arr::first($page->answers, fn (array $row) => ! $isRight($row)) ?? ['jump' => 'this']),
        }];
    }

    /** @return ?array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function typed(LessonPage $page, mixed $given): ?array
    {
        $text = is_scalar($given) ? Str::limit(Str::squish((string) $given), 500, '') : '';

        if ($text === '') {
            return null;
        }

        $row = Arr::first($page->answers, fn (array $row) => $page->type === 'numeric'
            ? self::numberMatches($row['text'], $text)
            : Str::is(Str::lower($row['text']), Str::lower($text)));

        return [['ids' => $row ? [$row['id']] : [], 'texts' => [$text]], $row ?? []];
    }

    /** The key is one number, or "lowest:highest". */
    private static function numberMatches(string $key, string $given): bool
    {
        $given = str_replace(',', '.', $given);

        if (! is_numeric($given)) {
            return false;
        }

        [$low, $high] = array_pad(explode(':', $key, 2), 2, null);
        $given = (float) $given;

        return $given >= (float) $low - 1e-9 && $given <= (float) ($high ?? $low) + 1e-9;
    }

    /** @return ?array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function matching(LessonPage $page, mixed $given): ?array
    {
        $options = self::options($page);
        $pairs = self::pairs($page);
        $chosen = [];

        foreach ($pairs as $pair) {
            $index = is_array($given) ? ($given[$pair['id']] ?? '') : '';

            if (! is_scalar($index) || ! ctype_digit((string) $index) || ! isset($options[(int) $index])) {
                return null;
            }

            $chosen[$pair['id']] = $options[(int) $index];
        }

        $right = collect($pairs)->every(fn (array $pair) => $chosen[$pair['id']] === $pair['match']);

        return [
            ['ids' => $chosen, 'texts' => array_map(fn (array $pair) => $pair['text'].' = '.$chosen[$pair['id']], $pairs)],
            $page->answers[$right ? 0 : 1],
        ];
    }

    /** @return ?array{0: array<string, mixed>, 1: array<string, mixed>} */
    private static function essay(LessonPage $page, mixed $given): ?array
    {
        $text = is_string($given) ? trim(Str::limit($given, 50000, '')) : '';

        return $text === '' ? null : [['ids' => [], 'texts' => [$text]], $page->answers[0]];
    }

    /** @return list<array<string, mixed>> */
    private static function pairs(LessonPage $page): array
    {
        return array_slice($page->answers, 2);
    }

    /**
     * In order of the alphabet, and chosen by number, so nothing shows which one belongs where.
     *
     * @return list<string>
     */
    private static function options(LessonPage $page): array
    {
        return collect(self::pairs($page))->pluck('match')->unique()->sort(SORT_NATURAL | SORT_FLAG_CASE)->values()->all();
    }
}
