<?php

namespace App\Lesson;

use App\Models\Activity;
use App\Models\Lesson;
use App\Models\LessonPage;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The kinds of page a lesson has, and the only writer of lesson pages. Callers authorise and validate first.
 *
 * A page keeps its answers as rows with an id, a text and a jump, and for questions also feedback and points.
 * More than 0 points means a right answer. A jump is "this", "next", "previous", "end", "unseen", "random" or a page id.
 */
final class Pages
{
    public const QUESTIONS = ['true_false', 'choice', 'short_answer', 'numeric', 'matching', 'essay'];

    /** Never shown to students; they only steer. */
    public const SIGNPOSTS = ['cluster', 'end_of_cluster', 'end_of_branch'];

    /** How many answer rows a type can have. Types that are missing have a fixed number. */
    public const ROWS = ['content' => [1, 10], 'choice' => [2, 10], 'short_answer' => [1, 10], 'numeric' => [1, 10], 'matching' => [4, 12]];

    /** @return array<string, string> */
    public static function types(): array
    {
        return [
            'content' => __('Content'),
            'true_false' => __('True or false'),
            'choice' => __('Multiple choice'),
            'short_answer' => __('Short answer'),
            'numeric' => __('Number'),
            'matching' => __('Matching'),
            'essay' => __('Essay'),
            'cluster' => __('Cluster'),
            'end_of_cluster' => __('End of cluster'),
            'end_of_branch' => __('End of branch'),
        ];
    }

    /** @return array{id: string, text: string, match: string, feedback: string, points: string, jump: string} */
    public static function row(string $jump = 'next', string $points = '0', string $text = '', string $id = ''): array
    {
        return ['id' => $id ?: Str::lower(Str::random(8)), 'text' => $text, 'match' => '', 'feedback' => '', 'points' => $points, 'jump' => $jump];
    }

    /**
     * The answer rows a new page starts with.
     *
     * @return list<array<string, string>>
     */
    public static function blank(string $type, ?LessonPage $branch = null): array
    {
        return match ($type) {
            'content' => [self::row(text: __('Continue'))],
            'true_false' => [self::row('next', '1', __('True')), self::row('this', '0', __('False'))],
            'choice' => [self::row('next', '1'), self::row('this'), self::row('this')],
            'short_answer', 'numeric' => [self::row('next', '1')],
            // The first two rows say what happens after a right and a wrong answer; the rest are the pairs.
            'matching' => [self::row('next', '1', id: 'right'), self::row('this', id: 'wrong'), self::row(), self::row(), self::row()],
            'essay' => [self::row('next', '1')],
            'cluster' => [self::row('unseen')],
            'end_of_cluster' => [self::row()],
            'end_of_branch' => [self::row($branch ? (string) $branch->id : 'next')],
        };
    }

    /**
     * Where an answer can lead.
     *
     * @return array<string|int, string>
     */
    public static function jumps(Activity $activity): array
    {
        return [
            'this' => __('This page'),
            'next' => __('Next page'),
            'previous' => __('Previous page'),
            'end' => __('End of the lesson'),
            'unseen' => __('A question not seen yet in this branch or cluster'),
            'random' => __('Any question in this branch or cluster'),
        ] + $activity->lesson->pages->pluck('title', 'id')->all();
    }

    public static function jumpName(Activity $activity, string|int $jump): string
    {
        return self::jumps($activity)[$jump] ?? __('Next page');
    }

    /** @param array<string, mixed> $values */
    public static function add(Lesson $lesson, ?LessonPage $after, array $values): LessonPage
    {
        return DB::transaction(function () use ($lesson, $after, $values) {
            // The lesson row is the lock, so two new pages cannot take one place.
            Lesson::whereKey($lesson->activity_id)->lockForUpdate()->first();
            $position = $after ? $after->position + 1 : 0;
            $lesson->pages()->where('position', '>=', $position)->increment('position');

            return $lesson->pages()->create(['position' => $position] + $values + ['in_menu' => true, 'allows_several' => false]);
        });
    }

    public static function move(Lesson $lesson, LessonPage $page, int $by): bool
    {
        return DB::transaction(function () use ($lesson, $page, $by) {
            Lesson::whereKey($lesson->activity_id)->lockForUpdate()->first();
            $order = $lesson->pages()->pluck('id')->all();
            $at = array_search($page->id, $order, true);
            $to = $at + $by;

            if ($at === false || ! isset($order[$to])) {
                return false;
            }

            array_splice($order, $at, 1);
            array_splice($order, $to, 0, [$page->id]);

            foreach ($order as $position => $id) {
                LessonPage::whereKey($id)->update(['position' => $position]);
            }

            return true;
        });
    }

    /**
     * Copies every page to another lesson. Jumps to a page follow it to its copy.
     *
     * @param  Collection<int, LessonPage>  $pages
     */
    public static function copy(Collection $pages, Activity $to): void
    {
        $copies = $pages->mapWithKeys(fn (LessonPage $page) => [
            $page->id => tap($page->replicate()->fill(['activity_id' => $to->id]))->save(),
        ]);

        $copies->each(fn (LessonPage $copy) => $copy->update(['answers' => array_map(
            fn (array $row) => ['jump' => is_numeric($row['jump']) ? (string) ($copies->get((int) $row['jump'])?->id ?? 'next') : $row['jump']] + $row,
            $copy->answers,
        )]));
    }
}
