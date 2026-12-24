<?php

namespace Addons\Wordgames\Livewire;

use Addons\Wordgames\Kind;
use Addons\Wordgames\Models\Game;
use Addons\Wordgames\Models\Play as Played;
use Addons\Wordgames\Models\Word;
use Addons\Wordgames\Plays;
use Addons\Wordgames\Round;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use App\People\RoleSwitch;
use Closure;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Renderless;
use Livewire\Component;

/**
 * Shown on the activity page: the start of a word game, the round that is on, and how it ended.
 * The answers stay on the server. The page gets only what Round::show() lets through.
 */
class Play extends Component
{
    /** Rounds one person can start in a minute. Making a crossword of a long list is a lot of work for the server. */
    private const int PER_MINUTE = 10;

    #[Locked]
    public Activity $activity;

    #[Locked]
    public ?int $playId = null;

    public function mount(): void
    {
        if (! $this->tries()) {
            $this->playId = Plays::current($this->activity, Auth::user())?->id;
        } elseif (($round = session($this->tryKey())) && Round::isOver($round)) {
            session()->forget($this->tryKey());
        }
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
    }

    public function start(): void
    {
        $this->resetErrorBag();
        $tries = $this->tries();
        $tries || Gate::authorize('participate', $this->activity);

        if (RateLimiter::hit('wordgames.start:'.Auth::id()) > self::PER_MINUTE) {
            $this->addError('start', __('You are starting rounds very quickly. Wait a minute and try again.'));

            return;
        }

        if ($tries) {
            $started = Plays::deal($this->activity);
            session([$this->tryKey() => $started]);
        } else {
            $started = $this->playId = Plays::start($this->activity, Auth::user())?->id;
        }

        $started === null
            ? $this->addError('start', __('No new round can be started. You have played them all, or the list of words is too short.'))
            : $this->turn();
    }

    public function letter(int $at, string $letter): void
    {
        $round = $this->move(Kind::Guess, fn (array $round) => Round::letter($round, $at, $letter));

        if ($round && $round['words'][$round['at']]['right'] !== null) {
            $this->turn();
        }
    }

    public function next(int $at): void
    {
        $this->move(Kind::Guess, fn (array $round) => Round::next($round, $at));
        $this->turn();
    }

    public function pair(int $word, int $clue): void
    {
        $round = $this->move(Kind::Pairs, fn (array $round) => Round::pair($round, $word, $clue));

        if ($round && Round::isOver($round)) {
            $this->turn();
        }
    }

    /** Keeps what is typed, so the round can go on later. The page has it already. */
    #[Renderless]
    public function type(int $word, string $text): void
    {
        $this->move(Kind::Crossword, fn (array $round) => Round::type($round, $word, $text));
    }

    /** @param  array<mixed>  $typed */
    public function check(int $checks, array $typed): void
    {
        $this->move(Kind::Crossword, fn (array $round) => Round::check($round, $checks, $typed));
        $this->turn();
    }

    public function render(): View
    {
        $user = Auth::user();
        $staff = $user->canMark($this->activity->course);
        $tries = $this->tries();
        $round = $tries ? session($this->tryKey()) : $this->stored()?->state;
        $over = $round && Round::isOver($round);
        $mayPlay = $tries || Gate::allows('participate', $this->activity);
        $left = $tries ? null : Plays::roundsLeft($this->activity, $user);
        $words = Word::where('activity_id', $this->activity->id)->count();
        $finished = Plays::finished($this->activity, $user);

        return view('wordgames::livewire.play', [
            'game' => Game::for($this->activity),
            'words' => $words,
            'staff' => $staff,
            'tries' => $tries,
            'round' => $round && ! $over && $mayPlay ? Round::show($round) : null,
            'stopped' => $round && ! $over && ! $mayPlay,
            'results' => $over ? Round::results($round) : null,
            'score' => $over ? Round::score($round) : null,
            'left' => $left,
            'mayStart' => $mayPlay && $words > 0 && $left !== 0,
            'best' => $tries ? null : (clone $finished)->max('score'),
            'own' => $tries ? collect() : $finished->latest('finished_at')->latest('id')->limit(10)->get(['id', 'score', 'finished_at']),
            // The same people as in the list of scores, so nobody who left the course.
            'players' => $staff ? Groups::limit(GradeBook::students($this->activity->course), $user, $this->activity, column: 'users.id')
                ->whereIn('users.id', Played::where('activity_id', $this->activity->id)->whereNotNull('finished_at')->select('user_id'))->count() : null,
        ]);
    }

    /** Staff, and staff trying out another role, leave no round behind: theirs is kept in the session. */
    private function tries(): bool
    {
        return Auth::user()->canMark($this->activity->course) || RoleSwitch::current(Auth::user(), $this->activity->course) !== null;
    }

    private function stored(): ?Played
    {
        try {
            return $this->playId ? Plays::find($this->activity, Auth::user(), $this->playId) : null;
        } catch (ModelNotFoundException) {
            $this->playId = null; // emptied by a reset while this page was open

            return null;
        }
    }

    private function tryKey(): string
    {
        return "wordgames.{$this->activity->id}";
    }

    /**
     * @param  Closure(array<string, mixed>): array<string, mixed>  $move
     * @return array<string, mixed>|null the round after the move; null when nothing can be played, and then the page says why
     */
    private function move(Kind $kind, Closure $move): ?array
    {
        // An old tab may still show another game.
        $checked = fn (array $round) => $round['game'] === $kind->value ? $move($round) : $round;

        if ($this->tries()) {
            if ($round = session($this->tryKey())) {
                session([$this->tryKey() => $round = $checked($round)]);
            }
        } elseif ($this->playId !== null && Gate::allows('participate', $this->activity)) {
            try {
                $play = Plays::move($this->activity, Auth::user(), $this->playId, $checked);
            } catch (ModelNotFoundException) {
                $this->playId = null; // emptied by a reset while this page was open

                return null;
            }

            $round = $play->state;

            // The page around this shows whether the activity is done.
            $play->finished_at && $this->js('$wire.$parent?.$refresh()');
        }

        return ($round['game'] ?? null) === $kind->value ? $round : null;
    }

    /** The page moves the focus to what comes next. */
    private function turn(): void
    {
        $this->dispatch('wordgames-turn');
    }
}
