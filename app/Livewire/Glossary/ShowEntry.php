<?php

namespace App\Livewire\Glossary;

use App\Glossary\Entries;
use App\Glossary\GlossaryType;
use App\Models\Activity;
use App\Models\GlossaryEntry;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** One entry with its comments. */
class ShowEntry extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    #[Locked]
    public int $entryId;

    public string $body = '';

    public function mount(Activity $activity, string $entry): void
    {
        abort_unless($activity->type === 'glossary', 404);
        $this->entryId = (int) $entry;
        $this->entry();
    }

    public function comment(): void
    {
        $entry = $this->entry();
        Gate::authorize('comment', $entry);
        $valid = $this->validate(['body' => ['required', 'string', 'max:5000']], attributes: ['body' => __('comment')]);

        Entries::comment($entry, Auth::user(), $valid['body']);
        $this->reset('body');
        Flux::toast(variant: 'success', text: __('Comment added.'));
    }

    public function deleteComment(int $id): void
    {
        $entry = $this->entry();
        $comment = $entry->comments()->findOrFail($id);
        abort_unless($comment->user_id === Auth::id() || Gate::allows('approve', $entry), 403);

        $comment->delete();
        Flux::toast(variant: 'success', text: __('Comment deleted.'));
    }

    public function approve(bool $approved): void
    {
        $entry = $this->entry();
        Gate::authorize('approve', $entry);

        Entries::approve($entry, $approved);
        Flux::toast(variant: 'success', text: $approved ? __('Entry approved.') : __('Entry hidden from students until you approve it.'));
    }

    public function delete(): void
    {
        $entry = $this->entry();
        Gate::authorize('update', $entry);

        Entries::delete($entry);
        session()->flash('status', __('Entry deleted.'));
        $this->redirect(route('activities.show', $this->activity), navigate: true);
    }

    public function render(): View
    {
        $entry = $this->entry();
        $entry->load(['aliases', 'categories', 'files', 'user']);

        return view('livewire.glossary.show-entry', [
            'entry' => $entry,
            'glossary' => $this->activity->glossary,
            'withAuthor' => GlossaryType::namesAuthors($this->activity->glossary) || Gate::allows('approve', $entry),
            'comments' => $this->activity->glossary->allows_comments ? $entry->comments()->with('user')->paginate(30) : null,
            'staff' => Gate::allows('approve', $entry),
        ])->title($entry->concept)->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function entry(): GlossaryEntry
    {
        Gate::authorize('view', $this->activity);
        $entry = Entries::visibleTo($this->activity, Auth::user())->findOrFail($this->entryId);
        $entry->setRelation('activity', $this->activity);
        Gate::authorize('view', $entry);

        return $entry;
    }
}
