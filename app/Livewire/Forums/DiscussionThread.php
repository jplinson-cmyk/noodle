<?php

namespace App\Livewire\Forums;

use App\Files\FileStore;
use App\Forums\Discussions;
use App\Forums\ForumKind;
use App\Forums\Ratings;
use App\Forums\Subscriptions;
use App\Forums\Thread;
use App\Forums\Tracking;
use App\Livewire\Forums\Concerns\TakesFiles;
use App\Models\Discussion;
use App\Models\Post;
use App\Support\Preferences;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

class DiscussionThread extends Component
{
    use TakesFiles, WithPagination;

    #[Locked]
    public Discussion $discussion;

    /** Shown inside the page of a single simple discussion, which has its own heading. */
    #[Locked]
    public bool $embedded = false;

    public string $mode = 'nested';

    /** The post the open reply box is under. */
    #[Locked]
    public ?int $replyingTo = null;

    public string $reply = '';

    public bool $privately = false;

    #[Locked]
    public ?int $editing = null;

    public string $editSubject = '';

    public string $editBody = '';

    public bool $subscribed = false;

    /** @var list<int> posts that were new when this page showed them. They keep their mark until the page is left. */
    #[Locked]
    public array $unread = [];

    public function mount(): void
    {
        $this->allow('view');
        $user = Auth::user();

        $mode = Preferences::get($user, 'forum_displaymode', 'nested');
        $this->mode = in_array($mode, Thread::MODES, true) ? $mode : 'nested';
        $this->subscribed = Subscriptions::toDiscussion($this->discussion, $user);

        // A link to one post opens the page it is on, whatever order this person reads in.
        if ($post = (int) request()->query('post')) {
            $this->setPage($this->thread()->pageOf($post) ?? 1);
        }
    }

    public function updatedMode(): void
    {
        $this->allow('view');
        $this->validate(['mode' => [Rule::in(Thread::MODES)]]);

        Preferences::set(Auth::user(), 'forum_displaymode', $this->mode);
        $this->resetPage();
    }

    public function updatedSubscribed(bool $on): void
    {
        $this->allow('view');
        abort_unless(Subscriptions::canChoose($this->discussion->activity), 403);

        Subscriptions::chooseDiscussion($this->discussion, Auth::user(), $on);
        Flux::toast(variant: 'success', text: $on ? __('You will be told about new posts here.') : __('You will no longer be told about new posts here.'));
    }

    public function startReply(int $postId): void
    {
        $post = $this->post($postId, 'reply');

        $this->cancelEdit();
        $this->cancelReply();
        $this->replyingTo = $post->id;
    }

    public function cancelReply(): void
    {
        $this->reset('replyingTo', 'reply', 'privately');
        $this->resetValidation();
    }

    /** Without an open reply box this answers the opening post. */
    public function postReply(): void
    {
        $this->allow('reply');
        $parent = $this->replyingTo === null ? null : $this->post($this->replyingTo, 'reply');
        $input = $this->validate(['reply' => ['required', 'string', 'max:20000']]);

        $post = Discussions::reply($this->discussion, Auth::user(), $input['reply'], $parent, [
            'private' => $this->privately && $parent && $this->mayAnswerPrivately($parent),
        ]);

        // Posting may have subscribed the author.
        $this->subscribed = Subscriptions::toDiscussion($this->discussion, Auth::user());
        $this->cancelReply();
        $this->setPage($this->thread()->pageOf($post->id) ?? 1);
        $this->dispatch('post-added', id: $post->id);
        Flux::toast(variant: 'success', text: __('Reply posted.'));
    }

    public function edit(int $id): void
    {
        $post = $this->post($id, 'update');

        $this->cancelReply();
        $this->reset('uploads');
        $this->editing = $post->id;
        $this->editSubject = $post->heading();
        $this->editBody = $post->body;
    }

    public function saveEdit(): void
    {
        $post = $this->post((int) $this->editing, 'update');
        $forum = $this->discussion->activity->forum;
        $input = $this->validate([
            'editSubject' => ['required', 'string', $post->parent_id === null ? 'max:200' : 'max:255'],
            'editBody' => ['required', 'string', 'max:20000'],
            ...$this->fileRules($forum, $post->files()->count()),
        ], $this->fileMessages($forum), ['editSubject' => __('subject'), 'editBody' => __('message')]);

        Discussions::edit($post, $input['editBody'], $input['editSubject'], Auth::user(), $this->uploads);
        $this->cancelEdit();
        Flux::toast(variant: 'success', text: __('Message saved.'));
    }

    public function cancelEdit(): void
    {
        $this->reset('editing', 'editSubject', 'editBody', 'uploads');
        $this->resetValidation();
    }

    public function removeFile(int $fileId): void
    {
        $post = $this->post((int) $this->editing, 'update');

        FileStore::delete($post->files()->findOrFail($fileId));
    }

    public function removePost(int $id): void
    {
        Discussions::removePost($this->post($id, 'delete'));
        Flux::toast(variant: 'success', text: __('Message removed.'));
    }

    /** An empty rating takes it back. */
    public function rate(int $id, string $rating): void
    {
        $post = $this->post($id, 'rate');
        $max = $this->discussion->activity->forum->rating_max;
        abort_unless($rating === '' || (ctype_digit($rating) && (int) $rating <= $max), 422);

        Ratings::rate($post, Auth::user(), $rating === '' ? null : (int) $rating);
        Flux::toast(variant: 'success', text: __('Rating saved.'));
    }

    public function star(bool $starred): void
    {
        $this->allow('view');
        Discussions::star($this->discussion, Auth::user(), $starred);
    }

    public function pin(bool $pinned): void
    {
        $this->allow('moderate');
        Discussions::pin($this->discussion, $pinned);
    }

    public function lock(bool $locked): void
    {
        $this->allow('moderate');
        Discussions::lock($this->discussion, $locked);
    }

    public function move(int $forumId): void
    {
        $this->allow('moderate');

        Discussions::move($this->discussion, Board::otherForums($this->discussion->activity)->findOrFail($forumId));
        Flux::toast(variant: 'success', text: __('Discussion moved.'));
    }

    public function removeDiscussion(): void
    {
        $this->allow('moderate');
        $activity = $this->discussion->activity;

        Discussions::remove($this->discussion);
        Flux::toast(variant: 'success', text: __('Discussion removed.'));
        $this->redirectRoute('activities.show', $activity, navigate: true);
    }

    public function render(): View
    {
        $this->allow('view');

        $user = Auth::user();
        $activity = $this->discussion->activity;
        $staff = $user->canMark($activity->course);
        $posts = $this->thread()->page($this->getPage());

        // Every post shares this discussion, so the policy does not load it again for each one.
        $posts->getCollection()->each->setRelation('discussion', $this->discussion);
        $this->unread = [...$this->unread, ...Tracking::show($activity, $user, $posts->getCollection())];
        $canReply = $user->can('reply', $this->discussion);
        $single = $activity->forum->type === ForumKind::Single;

        return view('livewire.forums.discussion-thread', [
            'activity' => $activity,
            'forum' => $activity->forum,
            'staff' => $staff,
            'ratingsShown' => Ratings::shownTo($activity, $user),
            'posts' => $posts,
            'locked' => $this->discussion->isLocked(),
            'canReply' => $canReply,
            'buttons' => $this->buttons($posts->getCollection(), $staff, $canReply),
            'single' => $single,
            'hidesReplies' => ! Discussions::mayReadReplies($this->discussion, $user),
            'canChoose' => Subscriptions::canChoose($activity),
            'starred' => $this->discussion->stars()->whereKey($user->id)->exists(),
            'privatePossible' => $this->replyingTo !== null && $this->mayAnswerPrivately($this->discussion->posts()->findOrFail($this->replyingTo)),
            'otherForums' => $staff && ! $single ? Board::otherForums($activity)->get(['id', 'title']) : collect(),
            ...$this->neighbours(),
        ])->layoutData(['course' => $activity->course, 'activity' => $activity])->title($this->discussion->title);
    }

    /**
     * What PostPolicy allows with each post. The discussion was asked about once, because the policy would ask again for every post.
     *
     * @param  Collection<int, Post>  $posts
     * @return array<int, list<string>>
     */
    private function buttons(Collection $posts, bool $staff, bool $canReply): array
    {
        $user = Auth::user();
        $since = now()->subMinutes(Discussions::editMinutes());

        return $posts->mapWithKeys(function (Post $post) use ($user, $staff, $canReply, $since) {
            $edit = ! $post->trashed() && ($staff || ($canReply && $post->user_id === $user->id && $post->created_at->gt($since)));

            return [$post->id => array_keys(array_filter([
                'update' => $edit,
                'delete' => $edit && $post->parent_id !== null,
                'reply' => $canReply && ! $post->trashed() && $post->private_to_user_id === null,
                'rate' => Ratings::isOpen($post, $user),
            ]))];
        })->all();
    }

    /** Staff can answer a student so that only that student sees it. */
    private function mayAnswerPrivately(Post $parent): bool
    {
        $course = $this->discussion->activity->course;

        return Auth::user()->canMark($course) && $parent->user->learnsIn($course);
    }

    /** @return array{newer: ?Discussion, older: ?Discussion} the discussions beside this one, by last post */
    private function neighbours(): array
    {
        if ($this->embedded) {
            return ['newer' => null, 'older' => null];
        }

        $near = fn (string $than, string $order) => Discussion::query()
            ->listedFor(Auth::user(), $this->discussion->activity)
            ->where(fn ($either) => $either
                ->where('last_post_at', $than, $this->discussion->last_post_at)
                ->orWhere(fn ($same) => $same->where('last_post_at', $this->discussion->last_post_at)->where('id', $than, $this->discussion->id)))
            ->orderBy('last_post_at', $order)->orderBy('id', $order)
            ->first(['id', 'title']);

        return ['newer' => $near('>', 'asc'), 'older' => $near('<', 'desc')];
    }

    private function thread(): Thread
    {
        return new Thread($this->discussion, Auth::user(), $this->mode);
    }

    private function allow(string $ability): void
    {
        Gate::authorize($ability, $this->discussion);
    }

    /** Looked up in this discussion, and only if this person may read it. */
    private function post(int $id, string $ability): Post
    {
        $this->allow('view');
        $post = $this->discussion->posts()->findOrFail($id)->setRelation('discussion', $this->discussion);
        Gate::authorize('view', $post);
        Gate::authorize($ability, $post);

        return $post;
    }
}
