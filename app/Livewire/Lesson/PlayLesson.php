<?php

namespace App\Livewire\Lesson;

use App\Lesson\Attempts;
use App\Lesson\Marking;
use App\Models\Activity;
use App\Models\LessonAttempt;
use App\Models\LessonPage;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Takes one person through a lesson, page by page. Answer keys stay on the server. */
class PlayLesson extends Component
{
    #[Locked]
    public Activity $activity;

    #[Locked]
    public int $attemptId;

    /** The page the form belongs to, so an old tab cannot answer another question. */
    #[Locked]
    public ?int $pageId = null;

    /** @var string|array<int|string, string>|null */
    public string|array|null $response = '';

    /** @var ?array{is_correct: ?bool, feedback: ?string, texts: list<string>, retry: bool} shown after an answer, until Continue. is_correct is null too when the lesson does not say it */
    #[Locked]
    public ?array $result = null;

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'lesson', 404);
        Gate::authorize('view', $activity);
        $attempt = Attempts::current($activity, Auth::user());

        if ($attempt === null) {
            $this->attemptId = 0;
            $this->redirect(route('activities.show', $activity), navigate: true);

            return;
        }

        $this->attemptId = $attempt->id;
        $this->show($attempt);
    }

    public function hydrate(): void
    {
        Gate::authorize('view', $this->activity);
    }

    public function answer(): void
    {
        if (! $attempt = $this->running()) {
            return;
        }

        $this->result = Attempts::answer($attempt, (int) $this->pageId, $this->response);

        if ($this->result && ! $this->activity->lesson->default_feedback) {
            // Nothing to tell: go straight on. Else the page data must not say what the page does not.
            $this->result = $this->result['feedback'] || $this->result['retry'] ? ['is_correct' => null] + $this->result : null;
        }

        if ($this->result === null) {
            $this->show($attempt);
        }
    }

    public function press(string $button): void
    {
        if ($attempt = $this->running()) {
            Attempts::press($attempt, $button);
            $this->show($attempt);
        }
    }

    public function skip(): void
    {
        if ($attempt = $this->running()) {
            Attempts::skip($attempt);
            $this->show($attempt);
        }
    }

    public function next(): void
    {
        if ($attempt = $this->running()) {
            $this->show($attempt);
        }
    }

    public function tryAgain(): void
    {
        if ($attempt = $this->running()) {
            Attempts::retry($attempt, (int) $this->pageId);
            $this->show($attempt);
        }
    }

    public function open(int $pageId): void
    {
        if ($attempt = $this->running()) {
            Attempts::open($attempt, $pageId);
            $this->show($attempt);
        }
    }

    /** A new attempt from the last page. The start page asks for the password, if there is one. */
    public function startAgain(): void
    {
        $user = Auth::user();
        $preview = Attempts::isPreview($this->activity, $user);

        if (! $preview && $this->activity->lesson->password !== null) {
            $this->redirect(route('activities.show', $this->activity), navigate: true);

            return;
        }

        $preview || Gate::authorize('participate', $this->activity);
        abort_unless(Attempts::current($this->activity, $user) || Attempts::mayStart($this->activity, $user), 403);

        $attempt = Attempts::start($this->activity, $user);
        $this->attemptId = $attempt->id;
        $this->show($attempt);
    }

    /** Called by the clock in the page when it reaches zero. */
    public function timeUp(): void
    {
        $this->running();
    }

    public function render(): View
    {
        $attempt = $this->attemptId ? $this->attempt() : null;
        $lesson = $this->activity->lesson;
        $page = $attempt && ($this->result || ! $attempt->finished_at) ? $lesson->pages->firstWhere('id', $this->pageId) : null;
        $next = $attempt?->finished_at ? $lesson->nextActivity : null;
        $released = $attempt && Attempts::showsScore($this->activity, Auth::user());

        return view('livewire.lesson.play-lesson', [
            'lesson' => $lesson,
            'attempt' => $attempt,
            'page' => $page,
            'question' => $page ? Marking::question($page, $attempt->id) : null,
            'noTries' => $page?->isQuestion() && ! $this->result && Attempts::triesLeft($attempt, $page) === 0,
            'progress' => $attempt && $lesson->shows_progress ? ($attempt->finished_at ? 100 : Attempts::progress($attempt)) : null,
            'score' => $released && ($lesson->shows_score || $attempt->finished_at) ? Attempts::score($attempt) : null,
            'menu' => $page && Attempts::showsMenu($attempt) ? $lesson->pages->where('type', 'content')->where('in_menu', true) : collect(),
            'secondsLeft' => $page && $attempt->expires_at && ! $attempt->finished_at ? max(0, (int) now()->diffInSeconds($attempt->expires_at)) : null,
            'media' => $page ? $this->activity->files()->where('collection', 'content')->first() : null,
            'next' => $next && Gate::allows('view', $next) ? $next : null,
            'mayRetake' => $attempt?->finished_at && ! $attempt->is_preview && $lesson->allows_retakes && Gate::allows('participate', $this->activity),
        ])->title($this->activity->title)->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function show(LessonAttempt $attempt): void
    {
        $this->resetErrorBag();
        $this->result = null;
        $page = $attempt->finished_at ? null : Attempts::look($attempt);

        if ($page === null && ! $attempt->finished_at) {
            Attempts::finish($attempt);
        }

        $this->pageId = $page?->id;
        $this->response = $page && $this->takesList($page) ? [] : '';
        $this->dispatch('lesson-page');
    }

    private function takesList(LessonPage $page): bool
    {
        return $page->type === 'matching' || ($page->type === 'choice' && $page->allows_several);
    }

    /** The attempt, if it can still go on. When time is over it is finished here and the end is shown. */
    private function running(): ?LessonAttempt
    {
        $attempt = $this->attempt();

        if (! $attempt->finished_at && Attempts::isOver($attempt)) {
            Attempts::finish($attempt);
        }

        if ($attempt->finished_at) {
            $this->result = null;

            return null;
        }

        $attempt->is_preview || Gate::authorize('participate', $this->activity);

        return $attempt;
    }

    private function attempt(): LessonAttempt
    {
        return LessonAttempt::where('activity_id', $this->activity->id)->where('user_id', Auth::id())->findOrFail($this->attemptId)
            ->setRelation('activity', $this->activity)->setRelation('user', Auth::user());
    }
}
