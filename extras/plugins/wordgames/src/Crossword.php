<?php

namespace Addons\Wordgames;

use Random\Randomizer;

/**
 * Lays words across and down so that they cross on equal letters. The longest word comes first. Each next one goes where
 * it crosses, and stays out when it fits nowhere. Of many orders the best one is kept: most words, then the narrowest grid.
 */
final class Crossword
{
    private const int ORDERS = 30;

    private const int FEWEST = 3;

    /** The most words of the list that one order looks at, so a long list takes no longer. Every order draws others. */
    private const int DRAWN = 60;

    /** @var array<int, array<int, array{letter: string, across: bool, down: bool}>> row => column => the letter and the directions it is read in */
    private array $cells = [];

    /** @var list<array{word: string, clue: string, x: int, y: int, across: bool}> */
    private array $placed = [];

    /**
     * @param  list<array{word: string, clue: string}>  $words
     * @param  int  $max  the most words to use
     * @return list<array{word: string, clue: string, x: int, y: int, across: bool, number: int}>|null null when fewer than three words cross
     */
    public static function make(array $words, int $max, Randomizer $random = new Randomizer): ?array
    {
        $words = array_map(fn (array $word) => $word + ['letters' => Words::letters($word['word'])], $words);
        $best = null;

        for ($i = 0; $i < self::ORDERS; $i++) {
            $order = array_slice($random->shuffleArray($words), 0, self::DRAWN);
            // The words whose turn it is, the longest first. The rest of the list stands by for those that do not fit.
            $longest = 0;

            foreach (array_slice($order, 0, $max) as $place => $word) {
                $longest = count($word['letters']) > count($order[$longest]['letters']) ? $place : $longest;
            }

            array_unshift($order, ...array_splice($order, $longest, 1));

            $try = self::from($order, $max);
            $best = $best === null || $try->rank() > $best->rank() ? $try : $best;
        }

        return count($best->placed) < self::FEWEST ? null : $best->numbered();
    }

    /** @param  list<array{word: string, clue: string, letters: list<string>}>  $order */
    private static function from(array $order, int $max): self
    {
        do {
            $grid = new self;
            $left = $order;
            $grid->put(array_shift($left), 0, 0, true);

            // A word that crosses nothing now may cross one that comes later.
            do {
                $before = count($left);

                foreach ($left as $i => $word) {
                    if (count($grid->placed) < $max && $spot = $grid->spot($word['letters'])) {
                        $grid->put($word, ...$spot);
                        unset($left[$i]);
                    }
                }
            } while (count($left) < $before);

            // Hardly anything crosses the first word, so try without it.
            array_shift($order);
        } while (count($grid->placed) < self::FEWEST && count($order) >= self::FEWEST);

        return $grid;
    }

    /** @return array{int, int, int} more words are better, then a grid that is narrow enough for a phone, then a smaller one */
    private function rank(): array
    {
        [$left, $top, $right, $bottom] = $this->edges();
        $sides = [$right - $left + 1, $bottom - $top + 1];

        return [count($this->placed), -min($sides), -array_product($sides)];
    }

    /** @return array{int, int, int, int} */
    private function edges(): array
    {
        $columns = array_merge(...array_map(array_keys(...), array_values($this->cells)));

        return [min($columns), min(array_keys($this->cells)), max($columns), max(array_keys($this->cells))];
    }

    /**
     * The place where a word crosses the most others.
     *
     * @param  list<string>  $letters
     * @return array{int, int, bool}|null column, row and whether it goes across
     */
    private function spot(array $letters): ?array
    {
        $best = null;
        $most = 0;

        foreach ($this->cells as $y => $row) {
            foreach ($row as $x => $cell) {
                if ($cell['across'] && $cell['down']) {
                    continue;
                }

                foreach (array_keys($letters, $cell['letter'], true) as $i) {
                    $spot = $cell['down'] ? [$x - $i, $y, true] : [$x, $y - $i, false];

                    if (($crossings = $this->crossings($letters, ...$spot)) > $most) {
                        [$best, $most] = [$spot, $crossings];
                    }
                }
            }
        }

        return $best;
    }

    /**
     * How many words this one would cross here. 0 when it does not fit, or touches a word that it does not cross.
     *
     * @param  list<string>  $letters
     */
    private function crossings(array $letters, int $x, int $y, bool $across): int
    {
        [$right, $down] = $across ? [1, 0] : [0, 1];
        $length = count($letters);
        $crossings = 0;

        if (isset($this->cells[$y - $down][$x - $right]) || isset($this->cells[$y + $down * $length][$x + $right * $length])) {
            return 0;
        }

        foreach ($letters as $i => $letter) {
            [$cx, $cy] = [$x + $right * $i, $y + $down * $i];
            $cell = $this->cells[$cy][$cx] ?? null;

            if ($cell !== null) {
                if ($cell['letter'] !== $letter || $cell[$across ? 'across' : 'down']) {
                    return 0;
                }

                $crossings++;
            } elseif (isset($this->cells[$cy + $right][$cx + $down]) || isset($this->cells[$cy - $right][$cx - $down])) {
                return 0; // there is a letter beside it
            }
        }

        return $crossings;
    }

    /** @param  array{word: string, clue: string, letters: list<string>}  $word */
    private function put(array $word, int $x, int $y, bool $across): void
    {
        foreach ($word['letters'] as $i => $letter) {
            [$cx, $cy] = $across ? [$x + $i, $y] : [$x, $y + $i];
            $this->cells[$cy][$cx] ??= ['letter' => $letter, 'across' => false, 'down' => false];
            $this->cells[$cy][$cx][$across ? 'across' : 'down'] = true;
        }

        $this->placed[] = ['word' => $word['word'], 'clue' => $word['clue'], 'x' => $x, 'y' => $y, 'across' => $across];
    }

    /**
     * From the top left corner, numbered line by line as in a newspaper.
     *
     * @return list<array{word: string, clue: string, x: int, y: int, across: bool, number: int}>
     */
    private function numbered(): array
    {
        [$left, $top, $right, $bottom] = $this->edges();
        $turn = $right - $left > $bottom - $top; // higher than wide fits a phone better

        $words = array_map(function (array $word) use ($left, $top, $turn): array {
            [$x, $y] = [$word['x'] - $left, $word['y'] - $top];

            return ($turn ? ['x' => $y, 'y' => $x, 'across' => ! $word['across']] : ['x' => $x, 'y' => $y]) + $word;
        }, $this->placed);

        usort($words, fn (array $a, array $b) => [$a['y'], $a['x'], $b['across']] <=> [$b['y'], $b['x'], $a['across']]);
        $number = 0;
        $last = null;

        foreach ($words as $i => $word) {
            $number += $last === [$word['x'], $word['y']] ? 0 : 1;
            $last = [$word['x'], $word['y']];
            $words[$i]['number'] = $number;
        }

        return $words;
    }
}
