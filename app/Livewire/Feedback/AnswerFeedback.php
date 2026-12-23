<?php

namespace App\Livewire\Feedback;

use App\Feedback\Questions;
use App\Feedback\Responses;
use App\Models\Activity;
use App\Models\FeedbackItem;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The survey itself, one page at a time. Staff can go through it as a preview. */
class AnswerFeedback extends Component
{
    #[Locked]
    public Activity $activity;

    /** What the person was told when they opened the form. */
    #[Locked]
    public bool $anonymous = true;

    #[Locked]
    public int $page = 0;

    #[Locked]
    public bool $finished = false;

    /** @var array<int, mixed> by item id */
    public array $answers = [];

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'feedback', 404);
        $this->activity = $activity;
        $this->anonymous = $activity->feedback->is_anonymous;

        if (! $this->isPreview() && ! $this->mayAnswer()) {
            $this->redirectRoute('activities.show', $activity, navigate: true);
        }

        foreach ($activity->feedback->items->whereIn('type', Questions::ASKED) as $item) {
            $this->answers[$item->id] = ($item->options['style'] ?? null) === 'checkbox' ? [] : '';
        }
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
    }

    public function nextPage(): void
    {
        $this->check($this->pages()[$this->page] ?? collect());
        $this->page = min($this->page + 1, count($this->pages()) - 1);
        $this->js('window.scrollTo(0, 0)');
    }

    public function previousPage(): void
    {
        $this->resetValidation();
        $this->page = max(0, $this->page - 1);
        $this->js('window.scrollTo(0, 0)');
    }

    public function send(): void
    {
        Gate::authorize('participate', $this->activity);

        if ($this->activity->feedback->is_anonymous !== $this->anonymous) {
            $this->anonymous = $this->activity->feedback->is_anonymous;
            $this->addError('answers', __('Your teacher changed whether names are recorded. Read the note above, then send your answers again.'));

            return;
        }

        // Stops on the page with a problem, or the message would be out of sight.
        foreach ($this->pages() as $index => $items) {
            $this->page = $index;
            $this->check($items);
        }

        Responses::send($this->activity, Auth::user(), $this->answers);

        $this->answers = [];
        $this->finished = true;
    }

    public function render(): View
    {
        $pages = $this->pages();
        $this->page = min($this->page, count($pages) - 1);

        return view('livewire.feedback.answer-feedback', [
            'feedback' => $this->activity->feedback,
            'items' => $pages[$this->page],
            'pageCount' => count($pages),
            'numbers' => $this->activity->feedback->numbers_questions ? Questions::numbers($this->activity->feedback->items) : [],
            'preview' => $this->isPreview(),
        ])->title($this->activity->title)
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @param  Collection<int, FeedbackItem>  $items */
    private function check(Collection $items): void
    {
        $rules = Questions::rules($items);

        if ($rules === []) {
            return;
        }

        $this->validate($rules, [
            'answers.*.required' => __('Answer this question.'),
            'answers.*.numeric' => __('Enter a number.'),
            'answers.*.min' => __('That is under the lowest number, :min.'),
            'answers.*.max' => __('That is over the limit of :max.'),
            'answers.*.in' => __('Choose one of the options.'),
            'answers.*.*.in' => __('Choose one of the options.'),
        ], Arr::map($rules, fn () => __('answer')));
    }

    /** @return list<Collection<int, FeedbackItem>> */
    private function pages(): array
    {
        return Questions::pages($this->activity->feedback->items);
    }

    private function isPreview(): bool
    {
        return Auth::user()->canMark($this->activity->course);
    }

    private function mayAnswer(): bool
    {
        return Gate::allows('participate', $this->activity)
            && ($this->activity->feedback->allows_many || ! Responses::hasAnswered($this->activity, Auth::user()));
    }
}
