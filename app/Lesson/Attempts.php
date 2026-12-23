<?php

namespace App\Lesson;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\Availability;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Lesson;
use App\Models\LessonAnswer;
use App\Models\LessonAttempt;
use App\Models\LessonPage;
use App\Models\User;
use App\People\RoleSwitch;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** The only writer of lesson attempts, answers and marks. Callers authorise first. */
final class Attempts
{
    /** Staff, and staff trying out the student role, leave no attempt behind that counts. */
    public static function isPreview(Activity $activity, User $user): bool
    {
        return ! $user->learnsIn($activity->course) || RoleSwitch::current($user, $activity->course) !== null;
    }

    /** The attempt this person is in the middle of. One whose time is over is finished here. */
    public static function current(Activity $activity, User $user): ?LessonAttempt
    {
        $attempt = LessonAttempt::where('activity_id', $activity->id)->where('user_id', $user->id)
            ->where('is_preview', self::isPreview($activity, $user))
            ->whereNull('finished_at')->latest('number')->first();

        if ($attempt === null) {
            return null;
        }

        $attempt->setRelation('activity', $activity)->setRelation('user', $user);

        if (self::isOver($attempt)) {
            self::finish($attempt);

            return null;
        }

        return $attempt;
    }

    /** @return Collection<int, LessonAttempt> */
    public static function finished(Activity $activity, User $user): Collection
    {
        return LessonAttempt::where('activity_id', $activity->id)->where('user_id', $user->id)
            ->where('is_preview', false)->whereNotNull('finished_at')->orderBy('number')->get();
    }

    public static function mayStart(Activity $activity, User $user): bool
    {
        return $activity->lesson->pages()->exists()
            && (self::isPreview($activity, $user) || $activity->lesson->allows_retakes || self::finished($activity, $user)->isEmpty());
    }

    public static function start(Activity $activity, User $user): LessonAttempt
    {
        $lesson = $activity->lesson;
        $preview = self::isPreview($activity, $user);

        if ($preview) {
            LessonAttempt::where('activity_id', $activity->id)->where('user_id', $user->id)->where('is_preview', true)->get()
                ->each(fn (LessonAttempt $old) => self::erase($old));
        }

        // Read before looking for an open attempt, so a second click that got in between has this number and stops us below.
        $number = 1 + (int) LessonAttempt::where('activity_id', $activity->id)->where('user_id', $user->id)->max('number');

        if ($current = self::current($activity, $user)) {
            return $current;
        }

        try {
            return LessonAttempt::create([
                'activity_id' => $activity->id,
                'user_id' => $user->id,
                'number' => $number,
                'lesson_page_id' => (new Navigator($lesson->pages, []))->first()?->id,
                'started_at' => now(),
                'expires_at' => $lesson->time_limit_minutes && ! $preview ? now()->addMinutes($lesson->time_limit_minutes) : null,
                'is_preview' => $preview,
            ])->setRelation('activity', $activity)->setRelation('user', $user);
        } catch (UniqueConstraintViolationException) {
            // A second click arrived first.
            return self::current($activity, $user) ?? throw ValidationException::withMessages(['start' => __('Please try again.')]);
        }
    }

    public static function isOver(LessonAttempt $attempt): bool
    {
        return ! $attempt->is_preview
            && ($attempt->isOutOfTime() || $attempt->activity->availability($attempt->user) === Availability::Closed);
    }

    /** The page this attempt is on, now counted as seen. Null when the student is through. */
    public static function look(LessonAttempt $attempt): ?LessonPage
    {
        if ($attempt->lesson_page_id === null) {
            return null;
        }

        $pages = $attempt->activity->lesson->pages;
        // The teacher may have deleted the page meanwhile.
        $page = $pages->firstWhere('id', $attempt->lesson_page_id) ?? (new Navigator($pages, []))->first();

        if ($page) {
            $attempt->lesson_page_id === $page->id || $attempt->update(['lesson_page_id' => $page->id]);
            $seen = ['lesson_attempt_id' => $attempt->id, 'lesson_page_id' => $page->id];
            LessonAnswer::where($seen)->exists() || LessonAnswer::create($seen);
        }

        return $page;
    }

    /** A button on a content page. */
    public static function press(LessonAttempt $attempt, string $button): void
    {
        self::onPage($attempt, function (LessonAttempt $attempt, LessonPage $page) use ($button) {
            $row = collect($page->type === 'content' ? $page->answers : [])->firstWhere('id', $button);

            $row && $attempt->update(['lesson_page_id' => self::navigator($attempt)->follow($page, $row['jump'])?->id]);
        });
    }

    /** Go on from a question that has no tries left. */
    public static function skip(LessonAttempt $attempt): void
    {
        self::onPage($attempt, function (LessonAttempt $attempt, LessonPage $page) {
            if (self::triesLeft($attempt, $page) === 0) {
                $attempt->update(['lesson_page_id' => self::navigator($attempt)->follow($page, 'next')?->id]);
            }
        });
    }

    /** A page picked from the lesson menu. */
    public static function open(LessonAttempt $attempt, int $pageId): void
    {
        $page = $attempt->activity->lesson->pages->where('type', 'content')->where('in_menu', true)->firstWhere('id', $pageId);
        abort_unless($page && self::showsMenu($attempt), 404);

        $attempt->update(['lesson_page_id' => $page->id]);
    }

    public static function restart(LessonAttempt $attempt): void
    {
        $attempt->update(['lesson_page_id' => (new Navigator($attempt->activity->lesson->pages, []))->first()?->id]);
    }

    /**
     * Marks one try and moves the attempt on.
     *
     * @return ?array{is_correct: ?bool, feedback: ?string, texts: list<string>, retry: bool} null when the page was already left
     *
     * @throws ValidationException when nothing was answered
     */
    public static function answer(LessonAttempt $attempt, int $pageId, mixed $given): ?array
    {
        return self::onPage($attempt, function (LessonAttempt $attempt, LessonPage $page) use ($pageId, $given) {
            $lesson = $attempt->activity->lesson;
            $left = self::triesLeft($attempt, $page);

            if ($page->id !== $pageId || ! $page->isQuestion() || $left === 0) {
                return null;
            }

            $marked = Marking::mark($page, $given, $lesson->custom_scoring)
                ?? throw ValidationException::withMessages(['response' => $page->type === 'matching' ? __('Choose an answer for every line.') : __('Answer the question first.')]);

            $attempt->answers()->create([
                'lesson_page_id' => $page->id,
                'response' => $marked['response'],
                'is_correct' => $marked['is_correct'],
                'points' => $marked['points'],
                'max_points' => $page->maxPoints($lesson->custom_scoring),
            ]);

            $again = $left === null || $left > 1;
            $next = match (true) {
                $marked['is_correct'] === true && $lesson->after_correct !== 'normal' => self::anotherQuestion($attempt),
                $marked['jump'] === 'this' && ! $again => self::navigator($attempt)->follow($page, 'next'),
                default => self::navigator($attempt)->follow($page, $marked['jump']),
            };
            $attempt->update(['lesson_page_id' => $next?->id]);

            $retry = $lesson->offers_retry && $marked['is_correct'] === false && $again;

            if ($next === null && ! $retry) {
                self::finish($attempt);
            }

            return [
                'is_correct' => $marked['is_correct'],
                'feedback' => $marked['feedback'],
                'texts' => $marked['response']['texts'],
                'retry' => $retry,
            ];
        });
    }

    /** Back to a question answered wrong, when the lesson offers that. */
    public static function retry(LessonAttempt $attempt, int $pageId): void
    {
        $page = $attempt->activity->lesson->pages->firstWhere('id', $pageId);
        $last = $attempt->answers()->whereNotNull('max_points')->reorder('id', 'desc')->first();

        if ($page && $attempt->activity->lesson->offers_retry && $last?->lesson_page_id === $page->id
            && $last->is_correct === false && self::triesLeft($attempt, $page) !== 0) {
            $attempt->update(['lesson_page_id' => $page->id]);
        }
    }

    /** How often this question can still be answered. Null means without limit. */
    public static function triesLeft(LessonAttempt $attempt, LessonPage $page): ?int
    {
        $max = $attempt->activity->lesson->max_tries;

        return $max === 0 ? null : max(0, $max - $attempt->answers()->where('lesson_page_id', $page->id)->whereNotNull('max_points')->count());
    }

    /** Also when time runs out. */
    public static function finish(LessonAttempt $attempt): void
    {
        DB::transaction(function () use ($attempt) {
            $row = LessonAttempt::lockForUpdate()->findOrFail($attempt->id);

            if ($row->finished_at === null) {
                $row->update([
                    'finished_at' => $row->isOutOfTime() ? $row->expires_at : now(),
                    'percent' => self::score($attempt)['percent'],
                ]);

                if (! $row->is_preview) {
                    Completion::record($attempt->activity, $attempt->user, 'submitted');
                    self::recordGrade($attempt->activity, $attempt->user);
                }
            }

            $attempt->setRawAttributes($row->getAttributes(), true);
        });
    }

    /** Runs every few minutes, for students who never came back. */
    public static function finishAbandoned(): void
    {
        LessonAttempt::whereNull('finished_at')->where('is_preview', false)
            ->where(fn (Builder $either) => $either->where('expires_at', '<=', now())
                ->orWhereHas('activity', fn (Builder $activity) => $activity->where('closes_at', '<=', now()))
                // At the end, but closed the page before pressing Continue.
                ->orWhere(fn (Builder $done) => $done->whereNull('lesson_page_id')->where('updated_at', '<=', now()->subHour())))
            ->whereHas('activity')
            ->with(['activity.course', 'activity.lesson', 'user'])
            ->lazyById(100)
            ->filter(fn (LessonAttempt $attempt) => $attempt->lesson_page_id === null || self::isOver($attempt))
            ->each(fn (LessonAttempt $attempt) => self::finish($attempt));
    }

    /**
     * The last try at each question counts. "percent" is null while a teacher still has to read an essay, and when
     * the lesson asks nothing.
     *
     * @return array{earned: float, possible: float, answered: int, waiting: int, percent: ?float}
     */
    public static function score(LessonAttempt $attempt): array
    {
        $lesson = $attempt->activity->lesson;
        $questions = $lesson->pages->filter->isQuestion();
        $last = $attempt->answers()->whereNotNull('max_points')->whereIn('lesson_page_id', $questions->modelKeys())->get()->keyBy('lesson_page_id');
        $earned = (float) $last->sum('points');
        $possible = (float) $last->sum('max_points');
        $waiting = $last->whereNull('points')->count();
        // Too few answers: each missing one counts like an average question with nothing earned.
        $counted = $last->isEmpty() ? 0.0 : $possible * max(1, $lesson->min_questions / $last->count());

        return [
            'earned' => $earned,
            'possible' => $possible,
            'answered' => $last->count(),
            'waiting' => $waiting,
            'percent' => match (true) {
                $questions->isEmpty() || $waiting > 0 => null,
                $counted == 0.0 => 0.0,
                default => round(100 * $earned / $counted, 2),
            },
        ];
    }

    /** The page someone is on is not done yet, so only the end is 100. */
    public static function progress(LessonAttempt $attempt): float
    {
        $shown = $attempt->activity->lesson->pages->whereNotIn('type', Pages::SIGNPOSTS)->modelKeys();
        $seen = $attempt->answers()->whereIn('lesson_page_id', $shown)->where('lesson_page_id', '!=', (int) $attempt->lesson_page_id)->distinct()->reorder()->count('lesson_page_id');

        return $shown === [] ? 0.0 : 100 * $seen / count($shown);
    }

    /** The menu can wait until a student has reached a mark. */
    public static function showsMenu(LessonAttempt $attempt): bool
    {
        $lesson = $attempt->activity->lesson;

        return $lesson->shows_menu && ($lesson->menu_min_percent === 0 || $attempt->is_preview
            || (float) self::finished($attempt->activity, $attempt->user)->max('percent') >= $lesson->menu_min_percent);
    }

    public static function markEssay(LessonAnswer $answer, User $marker, float $points, ?string $feedback): void
    {
        DB::transaction(function () use ($answer, $marker, $points, $feedback) {
            // Locked first, so two people marking different essays of one attempt see each other's marks.
            $attempt = LessonAttempt::lockForUpdate()->findOrFail($answer->lesson_attempt_id);
            $answer->update(['points' => $points, 'is_correct' => $points > 0, 'feedback' => trim((string) $feedback) ?: null, 'marked_by' => $marker->id]);

            $attempt->update(['percent' => self::score($attempt)['percent']]);
            self::recordGrade($attempt->activity, $attempt->user);
        });
    }

    /** May this student see scores and comments now? The gradebook decides. */
    public static function showsScore(Activity $activity, User $student): bool
    {
        $item = $activity->gradeItem;

        return $activity->lesson->is_practice || $item === null
            || ($item->is_visible && ! $item->grades()->where('user_id', $student->id)->where('is_hidden', true)->exists());
    }

    public static function recordGrade(Activity $activity, User $student, ?float $max = null): void
    {
        if ($activity->lesson->is_practice) {
            return;
        }

        $percents = fn () => self::finished($activity, $student)->pluck('percent')->filter(fn ($percent) => $percent !== null)->map(floatval(...));
        $item = GradeBook::itemFor($activity);

        if ($percents()->isEmpty() && $item->grades()->where('user_id', $student->id)->doesntExist()) {
            return;
        }

        DB::transaction(function () use ($activity, $item, $student, $max, $percents) {
            GradeBook::row($item, $student);
            $share = $activity->lesson->retake_grading === 'highest' ? $percents()->max() : $percents()->avg();

            GradeBook::record($item, $student, $share === null ? null : round($share / 100 * ($max ?? (float) $item->max_points), 2));
        });
    }

    /** After the maximum or the rule for several attempts changes. */
    public static function recordAll(Activity $activity, float $max): void
    {
        User::whereIn('id', LessonAttempt::where('activity_id', $activity->id)->where('is_preview', false)->whereNotNull('finished_at')->select('user_id'))
            ->get()->each(fn (User $student) => self::recordGrade($activity, $student, $max));
    }

    public static function delete(LessonAttempt $attempt): void
    {
        DB::transaction(function () use ($attempt) {
            $activity = $attempt->activity;
            $student = $attempt->user;
            Audit::log('lesson.attempt_deleted', $attempt, $activity->course, ['student_id' => $student->id, 'number' => $attempt->number, 'percent' => $attempt->percent]);
            self::erase($attempt);
            self::recordGrade($activity, $student);

            if ($activity->completion_rule->value === 'submitted' && self::finished($activity, $student)->isEmpty()) {
                Completion::forget($activity, $student);
            }
        });
    }

    private static function erase(LessonAttempt $attempt): void
    {
        $attempt->answers()->delete();
        $attempt->delete();
    }

    /** With the row locked, so a double click cannot answer or jump twice. */
    private static function onPage(LessonAttempt $attempt, callable $act): mixed
    {
        return DB::transaction(function () use ($attempt, $act) {
            $row = LessonAttempt::lockForUpdate()->findOrFail($attempt->id);
            $attempt->setRawAttributes($row->getAttributes(), true);
            $page = $attempt->activity->lesson->pages->firstWhere('id', $attempt->lesson_page_id);

            return $page && $attempt->finished_at === null ? $act($attempt, $page) : null;
        });
    }

    private static function navigator(LessonAttempt $attempt): Navigator
    {
        return new Navigator($attempt->activity->lesson->pages, $attempt->answers()->reorder()->distinct()->pluck('lesson_page_id')->all());
    }

    /** For "after a correct answer": questions come at random until the set number is answered or none is left. */
    private static function anotherQuestion(LessonAttempt $attempt): ?LessonPage
    {
        $lesson = $attempt->activity->lesson;
        $rows = $attempt->answers()->get(['lesson_page_id', 'max_points']);
        $answered = $rows->whereNotNull('max_points')->pluck('lesson_page_id')->unique();

        if ($lesson->pages_to_show > 0 && $answered->count() >= $lesson->pages_to_show) {
            return null;
        }

        $left = $lesson->pages->filter->isQuestion()
            ->whereNotIn('id', $lesson->after_correct === 'unseen' ? $rows->pluck('lesson_page_id') : $answered);

        return $left->isEmpty() ? null : $left->random();
    }
}
