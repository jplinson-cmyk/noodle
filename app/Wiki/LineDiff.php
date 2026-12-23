<?php

namespace App\Wiki;

/** What changed between two texts, line by line. */
final class LineDiff
{
    // shortcut: past this many comparisons the changed part is shown as all removed, then all added. Use a linear-space diff if long pages need better.
    private const LIMIT = 250_000;

    /** @return list<array{string, string}> [same, removed or added; the line] */
    public static function between(string $old, string $new): array
    {
        $old = explode("\n", str_replace("\r\n", "\n", $old));
        $new = explode("\n", str_replace("\r\n", "\n", $new));
        $shorter = min(count($old), count($new));
        $start = $end = 0;

        while ($start < $shorter && $old[$start] === $new[$start]) {
            $start++;
        }

        while ($end < $shorter - $start && $old[count($old) - 1 - $end] === $new[count($new) - 1 - $end]) {
            $end++;
        }

        $same = fn (string $line) => ['same', $line];

        return [
            ...array_map($same, array_slice($old, 0, $start)),
            ...self::middle(array_slice($old, $start, count($old) - $start - $end), array_slice($new, $start, count($new) - $start - $end)),
            ...array_map($same, array_slice($old, count($old) - $end)),
        ];
    }

    /**
     * Longest common run of lines.
     *
     * @param  list<string>  $old
     * @param  list<string>  $new
     * @return list<array{string, string}>
     */
    private static function middle(array $old, array $new): array
    {
        [$rows, $columns] = [count($old), count($new)];
        $length = array_fill(0, $rows + 1, []);

        if ($rows * $columns <= self::LIMIT) {
            for ($i = $rows - 1; $i >= 0; $i--) {
                for ($j = $columns - 1; $j >= 0; $j--) {
                    $length[$i][$j] = $old[$i] === $new[$j]
                        ? ($length[$i + 1][$j + 1] ?? 0) + 1
                        : max($length[$i + 1][$j] ?? 0, $length[$i][$j + 1] ?? 0);
                }
            }
        }

        $lines = [];
        $i = $j = 0;

        while ($i < $rows && $j < $columns) {
            if ($old[$i] === $new[$j]) {
                $lines[] = ['same', $old[$i++]];
                $j++;
            } elseif (($length[$i + 1][$j] ?? 0) >= ($length[$i][$j + 1] ?? 0)) {
                $lines[] = ['removed', $old[$i++]];
            } else {
                $lines[] = ['added', $new[$j++]];
            }
        }

        while ($i < $rows) {
            $lines[] = ['removed', $old[$i++]];
        }

        while ($j < $columns) {
            $lines[] = ['added', $new[$j++]];
        }

        return $lines;
    }
}
