<?php

namespace App\Quizzes\Reports;

/**
 * Classical test statistics, from plain numbers. Every result is null when there is too little to work it out.
 */
final class Statistics
{
    /** @param  array<int, float>  $values */
    public static function mean(array $values): ?float
    {
        return $values === [] ? null : array_sum($values) / count($values);
    }

    /** @param  array<int, float>  $values */
    public static function median(array $values): ?float
    {
        if ($values === []) {
            return null;
        }

        sort($values);
        $middle = intdiv(count($values), 2);

        return count($values) % 2 ? $values[$middle] : ($values[$middle - 1] + $values[$middle]) / 2;
    }

    /** @param  array<int, float>  $values */
    public static function deviation(array $values): ?float
    {
        $variance = self::covariance($values, $values);

        return $variance === null ? null : sqrt($variance);
    }

    /**
     * Sample covariance. Both lists are in the same order of attempts.
     *
     * @param  array<int, float>  $x
     * @param  array<int, float>  $y
     */
    public static function covariance(array $x, array $y): ?float
    {
        $n = count($x);

        if ($n < 2) {
            return null;
        }

        [$x, $y] = [array_values($x), array_values($y)];
        [$meanX, $meanY] = [self::mean($x), self::mean($y)];

        return array_sum(array_map(fn (float $a, float $b) => ($a - $meanX) * ($b - $meanY), $x, $y)) / ($n - 1);
    }

    /** @param  array<int, float>  $values */
    public static function skewness(array $values): ?float
    {
        $n = count($values);

        if ($n < 3 || ! ($variance = self::covariance($values, $values))) {
            return null;
        }

        return $n ** 2 / (($n - 1) * ($n - 2)) * self::moment($values, 3) / $variance ** 1.5;
    }

    /** @param  array<int, float>  $values */
    public static function kurtosis(array $values): ?float
    {
        $n = count($values);

        if ($n < 4 || ! ($variance = self::covariance($values, $values))) {
            return null;
        }

        $k4 = $n ** 2 * (($n + 1) * self::moment($values, 4) - 3 * ($n - 1) * self::moment($values, 2) ** 2)
            / (($n - 1) * ($n - 2) * ($n - 3));

        return $k4 / $variance ** 2;
    }

    /**
     * Cronbach's alpha as a percentage, with the two figures that follow from it.
     *
     * @param  array<int|string, array<int, float>>  $items  scores per question, each in the same order of attempts
     * @param  array<int, float>  $totals
     * @return array{consistency: ?float, error_ratio: ?float, standard_error: ?float}
     */
    public static function reliability(array $items, array $totals): array
    {
        $variance = self::covariance($totals, $totals);

        if (count($items) < 2 || ! $variance) {
            return ['consistency' => null, 'error_ratio' => null, 'standard_error' => null];
        }

        $parts = array_sum(array_map(fn (array $scores) => self::covariance($scores, $scores), $items));
        $alpha = count($items) / (count($items) - 1) * (1 - $parts / $variance);
        $ratio = sqrt(max(0, 1 - $alpha)); // alpha is at most 1, but floats can overshoot

        return ['consistency' => 100 * $alpha, 'error_ratio' => 100 * $ratio, 'standard_error' => $ratio * sqrt($variance)];
    }

    /**
     * How well each question works, as percentages.
     *
     * @param  array<int|string, array<int, float>>  $items  scores per question, each in the same order of attempts
     * @param  array<int|string, float>  $max  the most each question can give
     * @return array<int|string, array{facility: ?float, deviation: ?float, intended: ?float, effective: ?float, discrimination: ?float, efficiency: ?float}>
     */
    public static function questions(array $items, array $max): array
    {
        $totals = array_map(array_sum(...), self::transpose($items));
        $shares = array_map(fn (array $scores) => self::covariance($scores, $totals), $items);
        $roots = array_map(fn (?float $share) => $share === null || $share < 0 ? null : sqrt($share), $shares);
        $allRoots = array_sum($roots);
        $allMax = array_sum($max);
        $result = [];

        foreach ($items as $key => $scores) {
            $rest = array_map(fn (float $total, float $score) => $total - $score, $totals, $scores);
            $together = self::covariance($scores, $rest);
            $spread = self::deviation($scores) * self::deviation($rest);
            [$sorted, $sortedRest] = [$scores, $rest];
            sort($sorted);
            sort($sortedRest);
            $best = self::covariance($sorted, $sortedRest);

            $result[$key] = [
                'facility' => $max[$key] > 0 && $scores !== [] ? 100 * self::mean($scores) / $max[$key] : null,
                'deviation' => $max[$key] > 0 && count($scores) > 1 ? 100 * self::deviation($scores) / $max[$key] : null,
                'intended' => $allMax > 0 ? 100 * $max[$key] / $allMax : null,
                'effective' => $allRoots > 0 && $roots[$key] !== null ? 100 * $roots[$key] / $allRoots : null,
                'discrimination' => $spread > 0 ? 100 * $together / $spread : null,
                'efficiency' => $best > 0 ? 100 * $together / $best : null,
            ];
        }

        return $result;
    }

    /** @param  array<int, float>  $values */
    private static function moment(array $values, int $power): float
    {
        $mean = self::mean($values);

        return array_sum(array_map(fn (float $value) => ($value - $mean) ** $power, $values)) / count($values);
    }

    /**
     * @param  array<int|string, array<int, float>>  $items
     * @return array<int, array<int|string, float>>
     */
    private static function transpose(array $items): array
    {
        $rows = [];

        foreach ($items as $key => $scores) {
            foreach (array_values($scores) as $attempt => $score) {
                $rows[$attempt][$key] = $score;
            }
        }

        return $rows;
    }
}
