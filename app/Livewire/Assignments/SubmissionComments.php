<?php

namespace App\Livewire\Assignments;

use App\Assignments\Participants;
use App\Assignments\Submissions;
use App\Models\Submission;
use App\Models\SubmissionComment;
use Illuminate\Contracts\View\View;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The short conversation under one version of the work, between its writer and the markers. */
class SubmissionComments extends Component
{
    #[Locked]
    public Submission $submission;

    public string $comment = '';

    public function mount(): void
    {
        $this->authorize('view', $this->submission);
    }

    /** Runs on every later request too, because rights can end while the page is open. */
    public function hydrate(): void
    {
        $this->authorize('view', $this->submission);
    }

    public function add(): void
    {
        abort_if($this->submission->activity->course->hasEnded(), 403);
        $this->validate(['comment' => ['required', 'string', 'max:5000']]);

        Submissions::comment($this->submission, auth()->user(), $this->comment);
        $this->reset('comment');
    }

    public function render(): View
    {
        $activity = $this->submission->activity;

        return view('livewire.assignments.submission-comments', [
            'comments' => $this->submission->comments()->with('user')->orderBy('id')->get(),
            'canAdd' => ! $activity->course->hasEnded(),
        ]);
    }

    /** Neither side learns a name that the assignment hides from them. */
    protected function writer(SubmissionComment $comment): string
    {
        $activity = $this->submission->activity;
        $viewer = auth()->user();
        $byStaff = $comment->user->canMark($activity->course) && ! $this->submission->isBy($comment->user);

        return match (true) {
            $comment->user_id === $viewer->id => __('You'),
            $byStaff => $activity->assignment->hide_grader && $this->submission->isBy($viewer) ? __('Marker') : $comment->user->name,
            $activity->assignment->hidesNames() && ! $this->submission->isBy($viewer) => __('Participant :number', [
                'number' => Participants::numbers($activity, collect([$comment->user_id]))->get($comment->user_id),
            ]),
            default => $comment->user->name,
        };
    }
}
