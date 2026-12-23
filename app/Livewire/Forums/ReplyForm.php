<?php

namespace App\Livewire\Forums;

use App\Forums\Discussions;
use App\Forums\Subscriptions;
use App\Livewire\Forums\Concerns\TakesFiles;
use App\Models\Discussion;
use App\Models\Post;
use App\Support\Preferences;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The long form of a reply: subject, attachments and who is told. */
class ReplyForm extends Component
{
    use TakesFiles;

    #[Locked]
    public Discussion $discussion;

    #[Locked]
    public int $parentId;

    public string $subject = '';

    public string $body = '';

    public bool $subscribe = true;

    public bool $privately = false;

    public bool $mailNow = false;

    public function mount(): void
    {
        Gate::authorize('view', $this->discussion);

        $this->parentId = (int) request()->query('post') ?: $this->discussion->openingPost()->firstOrFail()->id;
        $answered = $this->answered();
        $this->subject = $answered->parent_id === null ? __('Re: :title', ['title' => $answered->heading()]) : $answered->heading();
        $this->subscribe = Subscriptions::toDiscussion($this->discussion, Auth::user())
            || Preferences::get(Auth::user(), 'forum_auto_subscribe', true);
    }

    public function save(): void
    {
        $parent = $this->answered();
        $forum = $this->discussion->activity->forum;
        $input = $this->validate([
            'subject' => ['required', 'string', 'max:255'],
            'body' => ['required', 'string', 'max:20000'],
            ...$this->fileRules($forum),
        ], $this->fileMessages($forum), ['body' => __('message')]);

        $post = Discussions::reply($this->discussion, Auth::user(), $input['body'], $parent, [
            'subject' => $input['subject'],
            'subscribe' => $this->subscribe,
            'files' => $this->uploads,
            'private' => $this->privately && $this->mayAnswerPrivately($parent),
            'mail_now' => $this->mailNow && $this->isStaff(),
        ]);

        $this->reset('body', 'uploads');
        $this->redirect(route('forums.discussion', ['discussion' => $this->discussion, 'post' => $post->id]).'#post-'.$post->id, navigate: true);
    }

    public function render(): View
    {
        $parent = $this->answered();
        $activity = $this->discussion->activity;

        return view('livewire.forums.reply-form', [
            'activity' => $activity,
            'forum' => $activity->forum,
            'answered' => $parent,
            'staff' => $this->isStaff(),
            'canChoose' => Subscriptions::canChoose($activity),
            'privatePossible' => $this->mayAnswerPrivately($parent),
            'allowance' => Discussions::allowance($activity, Auth::user()),
        ])->layoutData(['course' => $activity->course, 'activity' => $activity])
            ->title(__('Reply to :title', ['title' => $this->discussion->title]));
    }

    private function answered(): Post
    {
        $post = $this->discussion->posts()->with('user')->findOrFail($this->parentId)->setRelation('discussion', $this->discussion);
        Gate::authorize('view', $post);
        Gate::authorize('reply', $post);

        return $post;
    }

    private function mayAnswerPrivately(Post $parent): bool
    {
        return $this->isStaff() && $parent->user->learnsIn($this->discussion->activity->course);
    }

    private function isStaff(): bool
    {
        return Auth::user()->canMark($this->discussion->activity->course);
    }
}
