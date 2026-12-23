<?php

namespace App\Livewire\Profile;

use App\Models\Activity;
use App\Models\Discussion;
use App\Models\Post;
use App\Models\User;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** What one person wrote in the forums, newest first. The viewer sees only what they could read in the forum itself. */
class Posts extends Component
{
    use WithPagination;

    #[Locked]
    public int $personId;

    #[Locked]
    public ?int $courseId = null;

    /** Only the posts that started a discussion. */
    #[Locked]
    public bool $starts = false;

    public function mount(string $user): void
    {
        $this->personId = (int) $user;
        $this->courseId = request()->integer('course') ?: null;
        $this->starts = request()->boolean('starts');
    }

    public function render(): View
    {
        $viewer = Auth::user();
        $person = User::findOrFail($this->personId);
        Gate::authorize('viewProfile', $person);
        abort_if($person->erased_at !== null || ($person->suspended_at !== null && ! $viewer->managesSite()), 404);

        $courses = $viewer->coursesSharedWith($person);
        $course = $this->courseId ? ($courses->firstWhere('id', $this->courseId) ?? abort(404)) : null;
        $title = $this->starts ? __('Forum discussions') : __('Forum posts');

        return view('livewire.profile.posts', [
            'person' => $person,
            'course' => $course,
            'title' => $title,
            'posts' => $this->posts($viewer, $person, $course ? [$course->id] : $courses->modelKeys())->paginate(20),
        ])->title("{$person->name}: {$title}")->layoutData($course ? ['course' => $course] : []);
    }

    /**
     * @param  list<int>  $courseIds
     * @return Builder<Post>
     */
    private function posts(User $viewer, User $person, array $courseIds): Builder
    {
        $forums = Activity::query()
            ->whereIn('course_id', $courseIds)
            ->whereIn('id', Discussion::whereIn('id', Post::where('user_id', $person->id)->select('discussion_id'))->select('activity_id'))
            ->with(['course', 'forum', 'section'])
            ->get()
            ->filter(fn (Activity $forum) => $forum->forum !== null && $viewer->can('view', $forum));

        return Post::query()
            ->where('user_id', $person->id)
            ->when($this->starts, fn (Builder $query) => $query->whereNull('parent_id'))
            ->where(function (Builder $any) use ($forums, $viewer) {
                $any->whereKey([]); // nothing, unless a forum below adds it

                foreach ($forums as $forum) {
                    $any->orWhere(fn (Builder $in) => $in
                        ->whereIn('discussion_id', Discussion::query()->listedFor($viewer, $forum)->select('id'))
                        ->readableBy($viewer, $forum));
                }
            })
            ->with('discussion.activity.course')
            ->latest()
            ->latest('id');
    }
}
