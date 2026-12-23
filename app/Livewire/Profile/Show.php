<?php

namespace App\Livewire\Profile;

use App\Accounts\CustomFields;
use App\Badges\Badges;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Course;
use App\Models\User;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Route;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** One person's public page. With ?course= it shows them as a member of that course. */
class Show extends Component
{
    #[Locked]
    public int $personId;

    #[Locked]
    public ?int $courseId = null;

    public function mount(?string $user = null): void
    {
        $this->personId = $user === null ? Auth::id() : (int) $user;
        $this->courseId = request()->integer('course') ?: null;
    }

    public function render(): View
    {
        $viewer = Auth::user();
        $person = $viewer->id === $this->personId ? $viewer : User::findOrFail($this->personId);
        Gate::authorize('viewProfile', $person);

        $shared = $viewer->coursesSharedWith($person);
        $course = $this->courseId ? ($shared->firstWhere('id', $this->courseId) ?? abort(404)) : null;
        $self = $viewer->is($person);
        $staff = $viewer->managesSite() || $shared->contains(fn (Course $in) => $viewer->canMark($in));

        $role = $course ? $person->loadMissing('enrolments')->roleIn($course) : null;
        $marked = $course && ! $self && $role === CourseRole::Student && $viewer->can('viewGradebook', $course)
            && Groups::limitCourse(User::whereKey($person->id), $viewer, $course, column: 'id')->exists();

        return view('livewire.profile.show', [
            'reports' => array_filter([
                __('Browser sessions') => $self ? route('user.sessions') : null,
                __('Grades overview') => $self ? route('grades.overview') : null,
                __('Grades') => $marked ? route('grades.user', [$course, 'student' => $person->id]) : null,
                __('Logs') => $course && ! $self && $viewer->can('viewLogs', $course) ? route('reports.logs', [$course, 'person' => $person->id]) : null,
            ]),
            'person' => $person,
            'gone' => $person->erased_at !== null || ($person->suspended_at !== null && ! $viewer->managesSite()),
            'self' => $self,
            'staff' => $staff,
            'emailShown' => $self || $staff || $person->email_visibility === 'everyone' || ($person->email_visibility === 'course' && $shared->isNotEmpty()),
            'custom' => CustomFields::shownOn($person, $viewer),
            'shared' => $shared,
            'course' => $course,
            'role' => $role,
            'awards' => Badges::heldBy($person)->when(! $self, fn ($awards) => $awards->where('is_public', true))
                ->whereHas('badge', fn ($badge) => $badge->when($course, fn ($in) => $in->where('course_id', $course->id)))->limit(20)->get(),
            // Another builder's pages, when they are there.
            'messages' => ! $self && Route::has('messages.show') ? route('messages.show', $person) : null,
        ])->title($person->erased_at ? __('Deleted user') : $person->name)->layoutData($course ? ['course' => $course] : []);
    }
}
