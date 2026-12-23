<?php

namespace App\Livewire\Forums;

use App\Forums\Discussions;
use App\Forums\Subscriptions;
use App\Groups\Groups;
use App\Livewire\Forums\Concerns\TakesFiles;
use App\Models\Activity;
use App\Models\Discussion;
use App\Models\Group;
use App\Support\LocalTime;
use App\Support\Preferences;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

class CreateDiscussion extends Component
{
    use TakesFiles;

    #[Locked]
    public Activity $activity;

    public string $title = '';

    public string $body = '';

    public bool $subscribe = true;

    public bool $pinned = false;

    public bool $mailNow = false;

    public ?string $displayFrom = null;

    public ?string $displayUntil = null;

    /** A group id, or empty for all participants. */
    public string $group = '';

    public function mount(): void
    {
        $this->allow();

        $this->subscribe = (bool) Preferences::get(Auth::user(), 'forum_auto_subscribe', true);
        $this->group = $this->isStaff() ? '' : (string) $this->groups()->first()?->id;
    }

    public function save(): void
    {
        $this->allow();
        $forum = $this->activity->forum;
        $staff = $this->isStaff();

        $input = $this->validate([
            'title' => ['required', 'string', 'max:200'],
            'body' => ['required', 'string', 'max:20000'],
            'displayFrom' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'displayUntil' => ['nullable', 'date_format:Y-m-d\TH:i', ...($this->displayFrom ? ['after:displayFrom'] : [])],
            // Only staff may leave the group empty, which means everyone.
            'group' => [$staff || $this->groups()->isEmpty() ? 'nullable' : 'required', Rule::in($this->groups()->modelKeys())],
            ...$this->fileRules($forum),
        ], $this->fileMessages($forum), [
            'title' => __('subject'),
            'body' => __('message'),
            'displayFrom' => __('start of the display period'),
            'displayUntil' => __('end of the display period'),
        ]);

        $discussion = Discussions::start($this->activity, Auth::user(), $input['title'], $input['body'], [
            'subscribe' => $this->subscribe,
            'group_id' => $this->group === '' ? null : (int) $this->group,
            'files' => $this->uploads,
            // Fields only staff see, so anything else the browser sends is dropped here.
            ...($staff ? [
                'is_pinned' => $this->pinned,
                'mail_now' => $this->mailNow,
                'display_from' => LocalTime::toUtc($this->displayFrom),
                'display_until' => LocalTime::toUtc($this->displayUntil),
            ] : []),
        ]);

        // An empty form cannot be saved a second time.
        $this->reset('title', 'body', 'uploads');
        $this->redirectRoute('forums.discussion', $discussion, navigate: true);
    }

    public function render(): View
    {
        $this->allow();
        $announcement = $this->activity->forum->isAnnouncements();

        return view('livewire.forums.create-discussion', [
            'announcement' => $announcement,
            'forum' => $this->activity->forum,
            'staff' => $this->isStaff(),
            'groups' => $this->groups(),
            'canChoose' => Subscriptions::canChoose($this->activity),
            'allowance' => Discussions::allowance($this->activity, Auth::user()),
        ])->layoutData(['course' => $this->activity->course, 'activity' => $this->activity])
            ->title($announcement ? __('Add an announcement') : __('Add discussion topic'));
    }

    /**
     * The groups this person may post to: staff any they can see, students their own.
     *
     * @return Collection<int, Group>
     */
    private function groups(): Collection
    {
        return match (true) {
            Groups::mode($this->activity) === 'none' => new Collection,
            $this->isStaff() => Groups::choices(Auth::user(), $this->activity),
            default => Groups::mine(Auth::user(), $this->activity),
        };
    }

    private function isStaff(): bool
    {
        return Auth::user()->canMark($this->activity->course);
    }

    private function allow(): void
    {
        abort_unless($this->activity->forum !== null, 404);
        Gate::authorize('create', [Discussion::class, $this->activity]);
    }
}
