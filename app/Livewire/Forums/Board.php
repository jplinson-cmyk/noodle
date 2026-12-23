<?php

namespace App\Livewire\Forums;

use App\Forums\Discussions;
use App\Forums\ForumKind;
use App\Forums\Subscriptions;
use App\Forums\Tracking;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\Discussion;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** The list of discussions, shown on the activity page. A single simple discussion shows its thread instead. */
class Board extends Component
{
    use PicksGroup, WithPagination;

    private const PER_PAGE = 25;

    /** What each heading sorts by. Pinned and starred discussions stay on top. */
    private const SORTS = ['title' => 'title', 'starter' => 'starter_name', 'replies' => 'replies_count', 'last' => 'last_post_at'];

    #[Locked]
    public Activity $activity;

    #[Url(except: 'last')]
    public string $sort = 'last';

    #[Url(except: 'desc')]
    public string $direction = 'desc';

    public bool $subscribed = false;

    public function mount(): void
    {
        Gate::authorize('view', $this->activity);
        abort_if($this->activity->forum === null, 404);

        $this->subscribed = Subscriptions::toForum($this->activity, Auth::user());
    }

    /** A second click on the same heading turns the order round. */
    public function sortBy(string $column): void
    {
        abort_unless(isset(self::SORTS[$column]), 404);

        $this->direction = match (true) {
            $this->sort === $column => $this->direction === 'asc' ? 'desc' : 'asc',
            in_array($column, ['title', 'starter'], true) => 'asc',
            default => 'desc',
        };
        $this->sort = $column;
        $this->resetPage();
    }

    public function updatedSubscribed(bool $on): void
    {
        Gate::authorize('view', $this->activity);
        abort_unless(Subscriptions::canChoose($this->activity), 403);

        Subscriptions::chooseForum($this->activity, Auth::user(), $on);
        Flux::toast(variant: 'success', text: $on ? __('You will be told about new posts in this forum.') : __('You will no longer be told about this forum.'));
    }

    public function follow(int $discussionId, bool $on): void
    {
        $discussion = $this->discussion($discussionId, 'view');
        abort_unless(Subscriptions::canChoose($this->activity), 403);

        Subscriptions::chooseDiscussion($discussion, Auth::user(), $on);
    }

    public function star(int $discussionId, bool $starred): void
    {
        Discussions::star($this->discussion($discussionId, 'view'), Auth::user(), $starred);
    }

    public function track(bool $on): void
    {
        Gate::authorize('view', $this->activity);

        Tracking::choose($this->activity, Auth::user(), $on);
    }

    public function markRead(int $discussionId): void
    {
        Tracking::markRead($this->activity, Auth::user(), $this->discussion($discussionId, 'view'));
    }

    public function markAllRead(): void
    {
        Gate::authorize('view', $this->activity);

        Tracking::markRead($this->activity, Auth::user());
    }

    public function pin(int $discussionId, bool $pinned): void
    {
        Discussions::pin($this->discussion($discussionId, 'moderate'), $pinned);
    }

    public function lock(int $discussionId, bool $locked): void
    {
        Discussions::lock($this->discussion($discussionId, 'moderate'), $locked);
    }

    public function removeDiscussion(int $discussionId): void
    {
        Discussions::remove($this->discussion($discussionId, 'moderate'));
        Flux::toast(variant: 'success', text: __('Discussion removed.'));
    }

    public function move(int $discussionId, int $forumId): void
    {
        $discussion = $this->discussion($discussionId, 'moderate');

        Discussions::move($discussion, self::otherForums($this->activity)->findOrFail($forumId));
        Flux::toast(variant: 'success', text: __('Discussion moved.'));
    }

    public function render(): View
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $forum = $this->activity->forum;

        if ($forum->type === ForumKind::Single) {
            return view('livewire.forums.single', ['discussion' => $this->activity->discussions()->oldest('id')->first()]);
        }

        $staff = $user->canMark($this->activity->course);
        $group = $this->chosenGroup($this->activity);
        $discussions = Discussion::query()->listedFor($user, $this->activity)
            ->when($group, fn (Builder $query) => $query->where(fn (Builder $either) => $either->whereNull('group_id')->orWhere('group_id', $group)))
            // In a Q and A forum the count and the last post give nothing away about answers this person may not see yet.
            ->with(['user', 'group', 'lastPost' => fn ($post) => $post->readableBy($user, $this->activity)->with('user'), ...($forum->type === ForumKind::Blog ? ['openingPost.files'] : [])])
            ->withAggregate('user as starter_name', 'name')
            ->withCount(['posts as replies_count' => fn (Builder $posts) => $posts->whereNotNull('parent_id')->whereNull('private_to_user_id')->readableBy($user, $this->activity)])
            ->withExists(['stars as is_starred' => fn (Builder $stars) => $stars->whereKey($user->id)])
            ->orderByDesc('is_pinned')->orderByDesc('is_starred')
            ->orderBy(self::SORTS[$this->sort] ?? 'last_post_at', $this->direction === 'asc' ? 'asc' : 'desc')
            ->orderByDesc('id')
            ->paginate(self::PER_PAGE);

        // Every row belongs to this forum, so nothing loads it again.
        $discussions->getCollection()->each->setRelation('activity', $this->activity);

        return view('livewire.forums.board', [
            'forum' => $forum,
            'staff' => $staff,
            'announcements' => $forum->isAnnouncements(),
            'discussions' => $discussions,
            'unread' => Tracking::unread($this->activity, $user),
            'followed' => Subscriptions::ofDiscussions($this->activity, $user, $discussions->pluck('id')->all()),
            'canChoose' => Subscriptions::canChoose($this->activity),
            'canTrack' => Tracking::isOffered($this->activity, $user),
            'tracking' => Tracking::isOn($this->activity, $user),
            'create' => Gate::inspect('create', [Discussion::class, $this->activity]),
            'otherForums' => $staff ? self::otherForums($this->activity)->get(['id', 'title']) : collect(),
        ]);
    }

    /** @return Builder<Activity> forums of the same course a discussion can move to */
    public static function otherForums(Activity $activity): Builder
    {
        return Activity::query()->where('course_id', $activity->course_id)->where('type', 'forum')->whereKeyNot($activity->id)
            ->whereHas('forum', fn (Builder $forum) => $forum->where('type', '!=', ForumKind::Single))->orderBy('title');
    }

    private function discussion(int $id, string $ability): Discussion
    {
        $discussion = $this->activity->discussions()->findOrFail($id)->setRelation('activity', $this->activity);
        Gate::authorize($ability, $discussion);

        return $discussion;
    }
}
