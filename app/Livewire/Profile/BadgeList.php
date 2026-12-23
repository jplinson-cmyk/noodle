<?php

namespace App\Livewire\Profile;

use App\Badges\Badges;
use App\Models\Badge;
use App\Models\BadgeAward;
use App\Models\Course;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The badges of one course, or of the site when there is no course. Learners see only badges they can earn. */
class BadgeList extends Component
{
    #[Locked]
    public ?int $courseId = null;

    public function mount(?string $course = null): void
    {
        $this->courseId = $course === null ? null : (int) $course;
    }

    public function render(): View
    {
        $course = $this->courseId ? Course::findOrFail($this->courseId) : null;
        $course ? Gate::authorize('view', $course) : Gate::authorize('create', Badge::class);
        $manages = Gate::allows('create', [Badge::class, $course]);

        $badges = Badge::query()
            ->where('course_id', $course?->id)
            ->when(! $manages, fn ($query) => $query->where('status', 'active'))
            ->with(['image', 'course'])
            ->withCount('awards')
            ->orderBy('name')
            ->get();

        return view('livewire.profile.badge-list', [
            'course' => $course,
            'manages' => $manages,
            'badges' => $badges,
            'titles' => Badges::activityTitles($badges, Auth::user()),
            'held' => BadgeAward::where('user_id', Auth::id())->whereIn('badge_id', $badges->modelKeys())->pluck('hash', 'badge_id'),
        ])->title(__('Badges'))->layoutData($course ? ['course' => $course] : []);
    }
}
