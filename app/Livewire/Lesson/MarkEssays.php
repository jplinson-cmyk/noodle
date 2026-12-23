<?php

namespace App\Livewire\Lesson;

use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Lesson\Attempts;
use App\Models\Activity;
use App\Models\LessonAnswer;
use App\Models\LessonAttempt;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** The essays students wrote in a lesson. Those without a mark come first. */
class MarkEssays extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    #[Url]
    public bool $onlyWaiting = true;

    #[Locked]
    public ?int $answerId = null;

    public string $points = '';

    public ?string $feedback = '';

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'lesson', 404);
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        abort_unless(Auth::user()->canMark($this->activity->course), 403);
    }

    public function updatedOnlyWaiting(): void
    {
        $this->resetPage();
    }

    public function mark(int $id): void
    {
        $answer = $this->essays()->findOrFail($id);
        $this->resetErrorBag();
        $this->answerId = $answer->id;
        $this->points = $answer->points === null ? '' : (string) (float) $answer->points;
        $this->feedback = (string) $answer->feedback;
    }

    public function close(): void
    {
        $this->reset('answerId', 'points', 'feedback');
        $this->resetErrorBag();
    }

    public function save(): void
    {
        $answer = $this->essays()->with('attempt.user')->findOrFail((int) $this->answerId);
        abort_if($answer->attempt->user_id === Auth::id(), 403);
        $answer->attempt->setRelation('activity', $this->activity);

        $valid = $this->validate([
            'points' => ['required', 'numeric', 'decimal:0,2', 'min:0', 'max:'.(float) $answer->max_points],
            'feedback' => ['nullable', 'string', 'max:20000'],
        ]);

        Attempts::markEssay($answer, Auth::user(), (float) $valid['points'], $valid['feedback']);
        $this->close();
        Flux::toast(variant: 'success', text: __('Mark saved.'));
    }

    public function render(): View
    {
        $marking = $this->answerId;

        return view('livewire.lesson.mark-essays', [
            'essays' => $this->essays()->with(['page', 'attempt.user'])
                ->when($this->onlyWaiting, fn (Builder $query) => $query->where(fn (Builder $either) => $either->whereNull('points')->orWhere('id', $marking)))
                ->orderByRaw('case when points is null then 0 else 1 end')->orderBy('id')->paginate(20),
        ])->title(__('Mark essays'))->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return Builder<LessonAnswer> the essays of finished attempts this member of staff may see */
    private function essays(): Builder
    {
        $attempts = Groups::limit(
            LessonAttempt::where('lesson_attempts.activity_id', $this->activity->id)->where('is_preview', false)->whereNotNull('finished_at')
                ->whereIn('user_id', GradeBook::students($this->activity->course)->reorder()->select('users.id')),
            Auth::user(), $this->activity,
        );

        return LessonAnswer::whereNotNull('max_points')->whereIn('lesson_attempt_id', $attempts->select('lesson_attempts.id'))
            ->whereHas('page', fn (Builder $page) => $page->where('type', 'essay'));
    }
}
