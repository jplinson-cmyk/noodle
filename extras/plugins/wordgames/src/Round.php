<?php

namespace Addons\Wordgames;

use App\Support\Text;
use Illuminate\Support\Arr;

/**
 * The rules of the three games. A round is plain data: the words that were dealt and what the player did with them.
 * Every move gives back the round as it is then. One that makes no sense, such as a second click, changes nothing.
 * Only show() and results() may go to the page: the round itself holds the answers.
 *
 * "right" of a word is null until it is decided. For pairs it is the first try.
 */
final class Round
{
    /** Wrong letters before a word is lost. */
    public const int LIGHTS = 8;

    /** How often a crossword can be checked. */
    public const int CHECKS = 3;

    /**
     * @param  list<array{word: string, clue: string}>  $words  the whole list of the teacher
     * @return array<string, mixed>|null null when no crossword can be made of them
     */
    public static function deal(Kind $game, array $words, int $count): ?array
    {
        if ($game === Kind::Crossword) {
            $placed = Crossword::make($words, $count);

            return $placed === null ? null : [
                'game' => $game->value,
                'checks' => 0,
                'words' => array_map(fn (array $word) => $word + ['typed' => '', 'right' => null], $placed),
            ];
        }

        $dealt = array_slice(Arr::shuffle($words), 0, $count);

        return ['game' => $game->value] + ($game === Kind::Pairs ? [
            'words' => array_map(fn (array $word) => $word + ['right' => null, 'done' => false], $dealt),
            'clues' => Arr::shuffle(array_keys($dealt)), // place of the clue on the page => its word
            'last' => null,
        ] : [
            'words' => array_map(fn (array $word) => $word + ['tried' => [], 'right' => null], $dealt),
            'letters' => self::keyboard($words),
            'at' => 0,
        ]);
    }

    /** Guess the word: one letter for the word that is on. */
    public static function letter(array $round, int $at, string $letter): array
    {
        $word = $round['words'][$at] ?? null;

        if ($at !== $round['at'] || $word['right'] !== null || ! in_array($letter, $round['letters'], true) || in_array($letter, $word['tried'], true)) {
            return $round;
        }

        $word['tried'][] = $letter;
        $letters = Words::letters($word['word']);
        $word['right'] = match (true) {
            array_diff($letters, $word['tried']) === [] => true,
            count(array_diff($word['tried'], $letters)) >= self::LIGHTS => false,
            default => null,
        };
        $round['words'][$at] = $word;

        return $round;
    }

    /** Guess the word: on to the next one, once this one is decided. */
    public static function next(array $round, int $at): array
    {
        if ($at === $round['at'] && $round['words'][$at]['right'] !== null && isset($round['words'][$at + 1])) {
            $round['at']++;
        }

        return $round;
    }

    /** Pairs: a word and a clue, both by their place on the page. */
    public static function pair(array $round, int $word, int $clue): array
    {
        $answer = $round['clues'][$clue] ?? null;

        if ($answer === null || ($round['words'][$word]['done'] ?? true) || $round['words'][$answer]['done']) {
            return $round;
        }

        $right = $answer === $word;
        $round['words'][$word]['right'] ??= $right;
        $round['words'][$word]['done'] = $right;
        $round['last'] = ['word' => $word, 'right' => $right];

        return $round;
    }

    /** Crossword: keeps what was typed for a word that is not right yet. */
    public static function type(array $round, int $word, string $text): array
    {
        if (isset($round['words'][$word]) && $round['words'][$word]['right'] !== true) {
            // Room for the spaces and signs a player may type along.
            $round['words'][$word]['typed'] = mb_substr(Text::clean($text), 0, 2 * Words::LONGEST);
        }

        return $round;
    }

    /**
     * Crossword: marks every word.
     *
     * @param  int  $checks  how many there were on the page, so a double click costs one and not two
     * @param  array<mixed>  $typed  the words as they are on the page
     */
    public static function check(array $round, int $checks, array $typed): array
    {
        if ($checks !== $round['checks'] || self::isOver($round)) {
            return $round;
        }

        foreach (array_keys($round['words']) as $i) {
            $round = is_string($typed[$i] ?? null) ? self::type($round, $i, $typed[$i]) : $round;
            $word = $round['words'][$i];
            $round['words'][$i]['right'] = Words::key($word['typed']) === Words::key($word['word']);
        }

        $round['checks']++;

        return $round;
    }

    public static function isOver(array $round): bool
    {
        return match (Kind::from($round['game'])) {
            Kind::Guess => ! in_array(null, array_column($round['words'], 'right'), true),
            Kind::Pairs => ! in_array(false, array_column($round['words'], 'done'), true),
            Kind::Crossword => $round['checks'] >= self::CHECKS || self::right($round) === count($round['words']),
        };
    }

    /** How many words were right. */
    public static function right(array $round): int
    {
        return count(array_filter(array_column($round['words'], 'right')));
    }

    /** In percent. */
    public static function score(array $round): float
    {
        return round(100 * self::right($round) / count($round['words']), 2);
    }

    /** @return list<array{word: string, clue: string, right: bool}> the answers, for a round that is over */
    public static function results(array $round): array
    {
        return array_map(fn (array $word) => ['word' => $word['word'], 'clue' => $word['clue'], 'right' => $word['right'] === true], $round['words']);
    }

    /** @return array<string, mixed> what the page of a round that goes on may know: clues, lengths and what was right */
    public static function show(array $round): array
    {
        return ['game' => $round['game'], 'count' => count($round['words'])] + match (Kind::from($round['game'])) {
            Kind::Guess => self::showGuess($round),
            Kind::Pairs => self::showPairs($round),
            Kind::Crossword => self::showCrossword($round),
        };
    }

    private static function showGuess(array $round): array
    {
        ['word' => $text, 'clue' => $clue, 'tried' => $tried, 'right' => $right] = $round['words'][$round['at']];
        $letters = Words::letters($text);
        $last = Arr::last($tried);

        return [
            'at' => $round['at'],
            'clue' => $clue,
            'right' => $right,
            // The whole word once it is decided, else only the signs that are known. Null is a letter still to find.
            'signs' => array_map(fn (string $sign) => $right !== null || ! Words::isLetter($sign) || in_array(mb_strtolower($sign), $tried, true) ? $sign : null, Words::signs($text)),
            'letters' => array_map(fn (string $letter) => [
                'letter' => $letter,
                'right' => in_array($letter, $tried, true) ? in_array($letter, $letters, true) : null,
            ], $round['letters']),
            'last' => $last === null ? null : ['letter' => $last, 'right' => in_array($last, $letters, true)],
            'lights' => self::LIGHTS - count(array_diff($tried, $letters)),
        ];
    }

    private static function showPairs(array $round): array
    {
        $words = $round['words'];

        return [
            'words' => array_map(fn (array $word) => ['text' => $word['word'], 'done' => $word['done']], $words),
            'clues' => array_map(fn (int $i) => ['text' => $words[$i]['clue'], 'word' => $words[$i]['done'] ? $words[$i]['word'] : null], $round['clues']),
            'done' => count(array_filter(array_column($words, 'done'))),
            'last' => $round['last'] === null ? null : ['word' => $words[$round['last']['word']]['word'], 'right' => $round['last']['right']],
        ];
    }

    private static function showCrossword(array $round): array
    {
        $words = $cells = [];

        foreach ($round['words'] as $i => $word) {
            $count = count(Words::letters($word['word']));
            // The parts of "blue whale" are 4 and 5 letters long.
            $parts = array_map(fn (string $part) => count(Words::letters($part)), preg_split('/[^\p{L}\p{M}\p{N}]+/u', $word['word'], flags: PREG_SPLIT_NO_EMPTY));

            for ($n = 0; $n < $count; $n++) {
                [$x, $y] = $word['across'] ? [$word['x'] + $n, $word['y']] : [$word['x'], $word['y'] + $n];
                $cells["{$x}-{$y}"] ??= ['x' => $x, 'y' => $y, 'number' => null, 'words' => []];
                $cells["{$x}-{$y}"]['words'][] = [$i, $n];
                $n === 0 && $cells["{$x}-{$y}"]['number'] = $word['number'];
            }

            $words[] = [
                'number' => $word['number'], 'across' => $word['across'], 'clue' => $word['clue'],
                'count' => $count, 'parts' => implode(' + ', $parts), 'right' => $word['right'] === true,
            ];
        }

        return [
            'words' => $words,
            'typed' => array_column($round['words'], 'typed'),
            'cells' => array_values($cells),
            'columns' => 1 + max(array_column($cells, 'x')),
            'checks' => $round['checks'],
            'done' => self::right($round),
        ];
    }

    /**
     * The keys to choose from: every letter of the whole list, so they give nothing away about one word. With a to z
     * when the list has any of those.
     *
     * @param  list<array{word: string, clue: string}>  $words
     * @return list<string>
     */
    private static function keyboard(array $words): array
    {
        $letters = array_merge(...array_map(fn (array $word) => Words::letters($word['word']), $words));
        $letters = array_unique([...$letters, ...array_intersect($letters, range('a', 'z')) ? range('a', 'z') : []]);
        sort($letters, SORT_STRING);

        return $letters;
    }
}
