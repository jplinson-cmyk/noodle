<?php

namespace App\Livewire\Forums;

use App\Forums\Subscriptions;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\User;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** Who is told about new posts in this forum. Teachers can change it for others where the forum leaves a choice. */
class Subscribers extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    public string $search = '';

    public function updatedSearch(): void
    {
        $this->resetPage();
    }

    public function choose(int $userId, bool $on): void
    {
        $this->allow();
        Gate::authorize('update', $this->activity);
        abort_unless(Subscriptions::canChoose($this->activity), 403);

        Subscriptions::chooseForum($this->activity, $this->people()->findOrFail($userId), $on);
    }

    public function render(): View
    {
        $this->allow();
        $people = $this->people()->when($this->search !== '', fn (Builder $query) => $query->whereLike('name', "%{$this->search}%"))->paginate(50);
        $chosen = DB::table('forum_subscriptions')->where('activity_id', $this->activity->id)
            ->whereIn('user_id', $people->pluck('id'))->pluck('is_subscribed', 'user_id');
        $mode = $this->activity->forum->subscriptionMode();

        return view('livewire.forums.subscribers', [
            'people' => $people,
            'subscribed' => $people->mapWithKeys(fn (User $person) => [
                $person->id => $mode === 'forced' || ($mode !== 'disabled' && ($chosen[$person->id] ?? $mode === 'auto')),
            ]),
            'canChange' => Subscriptions::canChoose($this->activity) && Auth::user()->can('update', $this->activity),
            'mode' => $mode,
        ])->layoutData(['course' => $this->activity->course, 'activity' => $this->activity])
            ->title(__('Subscribers of :forum', ['forum' => $this->activity->title]));
    }

    /** @return Builder<User> whom this person may see, in the course and in this forum */
    private function people(): Builder
    {
        $people = User::query()->whereNull('suspended_at')
            ->whereIn('id', $this->activity->course->enrolments()->active()->select('user_id'))
            ->orderBy('name')->orderBy('id');

        return Groups::limit(Groups::limitCourse($people, Auth::user(), $this->activity->course, column: 'id'), Auth::user(), $this->activity, column: 'id');
    }

    private function allow(): void
    {
        abort_if($this->activity->forum === null, 404);
        Gate::authorize('view', $this->activity);
        abort_unless(Auth::user()->canMark($this->activity->course), 403);
    }
}
