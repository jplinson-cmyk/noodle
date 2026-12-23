<?php

namespace App\Livewire\Records;

use App\Models\Activity;
use App\Models\Record;
use App\Records\Records;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;

/** Single view: one entry with its comments. Without an entry in the address, the newest one. */
class RecordPage extends DatabasePage
{
    #[Locked]
    public ?int $entry = null;

    public string $comment = '';

    public function mount(Activity $activity, ?int $entry = null): void
    {
        $this->check();
        $this->entry = $entry ?? Records::visible(Auth::user(), $activity)->max('id');
    }

    protected function allow(): void {}

    public function approve(bool $approved): void
    {
        Gate::authorize('moderate', [Record::class, $this->activity]);
        Records::approve($this->record(), $approved);
        Flux::toast(variant: 'success', text: $approved ? __('Entry approved.') : __('Approval undone.'));
    }

    public function removeEntry(): void
    {
        $record = $this->record();
        Gate::authorize('delete', $record);
        Records::remove($record);
        Flux::toast(variant: 'success', text: __('Entry deleted.'));
        $this->redirectRoute('activities.show', $this->activity, navigate: true);
    }

    public function postComment(): void
    {
        $record = $this->record();
        Gate::authorize('comment', $record);
        $input = $this->validate(['comment' => ['required', 'string', 'max:5000']]);

        Records::comment($record, Auth::user(), $input['comment']);
        $this->reset('comment');
        Flux::toast(variant: 'success', text: __('Comment added.'));
    }

    public function removeComment(int $id): void
    {
        $record = $this->record();
        $comment = $record->comments()->findOrFail($id);
        Gate::authorize('deleteComment', [$record, $comment]);
        $comment->delete();
        Flux::toast(variant: 'success', text: __('Comment deleted.'));
    }

    public function render(): View
    {
        $user = Auth::user();
        $record = $this->entry === null ? null : $this->record();
        $record?->load('values', 'files', 'comments.user');
        $staff = $user->can('moderate', [Record::class, $this->activity]);

        return $this->page('record-page', __('Single view'), [
            'set' => $this->activity->recordSet,
            'record' => $record,
            'staff' => $staff,
            'canContribute' => ! $staff && $user->can('contribute', [Record::class, $this->activity]),
            'canAdd' => $user->can('create', [Record::class, $this->activity]),
            'canComment' => $record && $user->can('comment', $record),
            'older' => $record ? Records::visible($user, $this->activity)->where('id', '<', $record->id)->max('id') : null,
            'newer' => $record ? Records::visible($user, $this->activity)->where('id', '>', $record->id)->min('id') : null,
        ]);
    }

    private function record(): Record
    {
        return Records::visible(Auth::user(), $this->activity)->with('user')->findOrFail($this->entry)
            ->setRelation('activity', $this->activity);
    }
}
