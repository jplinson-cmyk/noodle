<?php

namespace Addons\Wordgames;

use Addons\Wordgames\Models\Game;
use Addons\Wordgames\Models\Play;
use Addons\Wordgames\Models\Word;
use App\Completion\Completion;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Enrolment;
use App\Models\User;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/** The only writer of rounds and of the grades that follow from them. Callers authorise first. */
final class Plays
{
    /** @return array<string, mixed>|null a new round of this game; null when the list is too short for one */
    public static function deal(Activity $activity): ?array
    {
        $game = Game::for($activity);
        $words = Word::where('activity_id', $activity->id)->orderBy('position')->get(['word', 'clue'])->toArray();

        return $words === [] ? null : Round::deal($game->game, $words, $game->words_per_round);
    }

    /** The round this student is in the middle of. */
    public static function current(Activity $activity, User $student): ?Play
    {
        return self::of($activity, $student)->whereNull('finished_at')->orderBy('id')->first();
    }

    /** Only a round of this student in this activity. */
    public static function find(Activity $activity, User $student, int $id): Play
    {
        return self::of($activity, $student)->findOrFail($id);
    }

    /** @return Builder<Play> */
    public static function finished(Activity $activity, User $student): Builder
    {
        return self::of($activity, $student)->whereNotNull('finished_at');
    }

    /** Null means without limit. */
    public static function roundsLeft(Activity $activity, User $student): ?int
    {
        $max = Game::for($activity)->max_rounds;

        return $max === 0 ? null : max(0, $max - self::finished($activity, $student)->count());
    }

    /** The round that is open, or else a new one. Null when there is none left, or no game can be made of the list. */
    public static function start(Activity $activity, User $student): ?Play
    {
        // Looked at first, because a crossword takes a moment to make. Also for that reason it is made before anything is locked.
        if ($open = self::current($activity, $student)) {
            return $open;
        }

        if (self::roundsLeft($activity, $student) === 0) {
            return null;
        }

        $round = self::deal($activity);

        return DB::transaction(function () use ($activity, $student, $round): ?Play {
            // Two clicks at the same moment wait for each other here, so the second one finds the round of the first.
            Enrolment::where('course_id', $activity->course_id)->where('user_id', $student->id)->orderBy('id')->lockForUpdate()->get('id');

            return self::current($activity, $student) ?? ($round === null || self::roundsLeft($activity, $student) === 0 ? null : Play::create([
                'activity_id' => $activity->id,
                'user_id' => $student->id,
                'state' => $round,
                'started_at' => now(),
            ]));
        });
    }

    /**
     * One move of the student. The round is locked, so two moves at once both count. After the last one it is closed.
     *
     * @param  Closure(array<string, mixed>): array<string, mixed>  $move
     */
    public static function move(Activity $activity, User $student, int $id, Closure $move): Play
    {
        return DB::transaction(function () use ($activity, $student, $id, $move): Play {
            $play = self::of($activity, $student)->lockForUpdate()->findOrFail($id);

            if ($play->finished_at !== null) {
                return $play;
            }

            $play->state = $move($play->state);

            if (Round::isOver($play->state)) {
                // A teacher who makes a graded game of practice, or the other way round, comes before this or after it.
                Game::whereKey($activity->id)->sharedLock()->first();
                $play->fill(['score' => Round::score($play->state), 'finished_at' => now()])->save();
                Completion::record($activity, $student, 'submitted');
                self::recordBest($activity, $student);
            } else {
                $play->save();
            }

            return $play;
        });
    }

    /** Practice has no grade. */
    public static function recordBest(Activity $activity, User $student): void
    {
        if (Game::for($activity)->is_practice) {
            return;
        }

        $item = GradeBook::itemFor($activity);

        DB::transaction(function () use ($activity, $student, $item): void {
            GradeBook::row($item, $student);
            $best = self::finished($activity, $student)->max('score');

            GradeBook::record($item, $student, $best === null ? null : round($best / 100 * (float) $item->max_points, 2));
        });
    }

    /**
     * When practice becomes a game that counts.
     * shortcut: one student after the other in one request, move it to a job when that takes too long in a very big course
     */
    public static function recordAll(Activity $activity): void
    {
        User::whereIn('id', Play::where('activity_id', $activity->id)->whereNotNull('finished_at')->select('user_id'))
            ->get()->each(fn (User $student) => self::recordBest($activity, $student));
    }

    /** @return list<array<string, mixed>> for the copy of a person's own data */
    public static function ownData(User $person): array
    {
        return Play::where('user_id', $person->id)->with(['activity' => fn ($activity) => $activity->withTrashed()])->orderBy('id')->get()->map(fn (Play $play) => [
            'game' => $play->activity?->title,
            'started_at' => $play->started_at,
            'finished_at' => $play->finished_at,
            'percent' => $play->score,
        ])->all();
    }

    /** @return Builder<Play> */
    private static function of(Activity $activity, User $student): Builder
    {
        return Play::where('activity_id', $activity->id)->where('user_id', $student->id);
    }
}
