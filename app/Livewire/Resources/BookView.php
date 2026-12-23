<?php

namespace App\Livewire\Resources;

use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Models\BookChapter;
use App\Resources\Chapters;
use App\Support\EditMode;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** One chapter at a time beside the table of contents. The chapter is in the address, so it can be linked to. */
class BookView extends Component
{
    #[Locked]
    public Activity $activity;

    #[Locked]
    public ?int $chapterId = null;

    public function mount(): void
    {
        $this->chapterId = request()->integer('chapter') ?: null;
    }

    public function moveChapter(int $id, int $step): void
    {
        Chapters::move($this->chapter($id), $step <=> 0);
    }

    public function hideChapter(int $id): void
    {
        $chapter = $this->chapter($id);
        $chapter->update(['is_hidden' => ! $chapter->is_hidden]);
    }

    public function deleteChapter(int $id): void
    {
        Chapters::delete($this->chapter($id));

        if (! $this->activity->book->chapters()->whereKey($this->chapterId)->exists()) {
            $this->chapterId = null;
        }
    }

    public function render(): View
    {
        Gate::authorize('view', $this->activity);

        $rows = Chapters::outline($this->activity->book, Auth::user()->canMark($this->activity->course));
        abort_if($this->chapterId !== null && ! $rows->has($this->chapterId), 404);

        $ids = $rows->keys();
        $at = $this->chapterId === null ? 0 : $ids->search($this->chapterId);
        $canEdit = Auth::user()->can('update', $this->activity);

        // The rule "Reach the last chapter". The page around this was drawn a moment earlier, so it has to look again.
        if ($this->activity->completion_rule === CompletionRule::Submitted && $at === $rows->count() - 1
            && Auth::user()->learnsIn($this->activity->course) && $this->activity->completions()->where('user_id', Auth::id())->doesntExist()) {
            Completion::record($this->activity, Auth::user(), 'submitted');
            $this->js('$wire.$parent?.$refresh()');
        }

        return view('livewire.resources.book-view', [
            'book' => $this->activity->book,
            'rows' => $rows,
            'current' => $rows->isEmpty() ? null : $this->activity->book->chapters()->find($ids[$at]),
            'previous' => $rows->get($ids->get($at - 1)),
            'next' => $rows->get($ids->get($at + 1)),
            'canEdit' => $canEdit,
            'editing' => $canEdit && EditMode::on(),
        ]);
    }

    private function chapter(int $id): BookChapter
    {
        Gate::authorize('update', $this->activity);

        return $this->activity->book->chapters()->findOrFail($id);
    }
}
