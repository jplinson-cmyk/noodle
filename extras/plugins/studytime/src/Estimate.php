<?php

namespace Addons\Studytime;

/** The one place that says how much time a list of opened pages stands for. */
final class Estimate
{
    /** Seconds. A longer time without a new page ends the visit. */
    public const int PAUSE = 30 * 60;

    /** Seconds for the last page of a visit, because nothing tells when the person stopped. */
    private const int LAST = 60;

    /**
     * The time until the next page goes to the course of the first one. Only what falls between $from and $to counts.
     *
     * @param  list<array{int, ?int}>  $pages  everything one person did, in order of time: the second it happened, and the course or null
     * @return array<int, int> course id => whole minutes, without courses that round to nothing
     */
    public static function minutes(array $pages, int $from, int $to): array
    {
        $seconds = [];

        foreach ($pages as $i => [$at, $course]) {
            $next = $pages[$i + 1][0] ?? PHP_INT_MAX;
            $end = $next - $at > self::PAUSE ? $at + self::LAST : $next;

            if ($course !== null) {
                $seconds[$course] = ($seconds[$course] ?? 0) + max(0, min($end, $to) - max($at, $from));
            }
        }

        return array_filter(array_map(fn (int $time) => (int) round($time / 60), $seconds));
    }
}
