<?php

namespace App\Quizzes;

use App\Enums\AttemptStatus;
use App\Models\QuizAttempt;

/** The review grid of a quiz: what a student may see, and when. Staff who can mark always see everything. */
class ReviewOptions
{
    public const WHEN = ['during', 'immediately', 'open', 'closed'];

    public const WHAT = ['attempt', 'correct', 'marks', 'specific', 'general', 'answer', 'overall'];

    /** How long after submitting the "immediately after" column applies. */
    private const MOMENT_MINUTES = 2;

    /** @return array<string, array<string, bool>> nothing during the attempt, everything afterwards */
    public static function defaults(): array
    {
        $all = array_fill_keys(self::WHAT, true);

        return ['during' => array_fill_keys(self::WHAT, false), 'immediately' => $all, 'open' => $all, 'closed' => $all];
    }

    /**
     * What the student may see of this attempt at this moment, by WHAT. Marks still wait for the grade item to be released.
     * The closing date is read from $attempt->activity, so set a personal one there first.
     *
     * @return array<string, bool>
     */
    public static function for(QuizAttempt $attempt): array
    {
        $column = $attempt->quiz->review[self::now($attempt)] ?? [];
        $shown = array_map(fn (string $what) => (bool) ($column[$what] ?? false), array_combine(self::WHAT, self::WHAT));

        // Without the attempt itself there is nothing to attach the rest to, except the marks and the overall message.
        return $shown['attempt'] ? $shown : [
            ...array_fill_keys(self::WHAT, false), 'marks' => $shown['marks'], 'overall' => $shown['overall'],
        ];
    }

    private static function now(QuizAttempt $attempt): string
    {
        $closes = $attempt->activity->closes_at;

        return match (true) {
            $attempt->status === AttemptStatus::InProgress => 'during',
            (bool) $attempt->submitted_at?->gt(now()->subMinutes(self::MOMENT_MINUTES)) => 'immediately',
            $closes === null || $closes->isFuture() => 'open',
            default => 'closed',
        };
    }
}
