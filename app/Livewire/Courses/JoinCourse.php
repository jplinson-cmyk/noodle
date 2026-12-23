<?php

namespace App\Livewire\Courses;

use App\Courses\Enrolments;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Course;
use App\Models\Enrolment;
use App\Notifications\Courses\AddedToCourse;
use App\People\EnrolmentMethods;
use App\People\Guests;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** The ways into a course for someone who is not in it. */
#[Title('Enrolment options')]
class JoinCourse extends Component
{
    #[Locked]
    public Course $course;

    public string $key = '';

    public string $password = '';

    public function mount(Course $course): void
    {
        $this->authorize('seeInCatalogue', $course);

        $this->course = $course;

        if (Auth::user()->roleIn($course) !== null) {
            $this->enter();
        }
    }

    public function join(): void
    {
        $this->authorize('seeInCatalogue', $this->course);

        if (Auth::user()->roleIn($this->course) !== null) {
            $this->enter();

            return;
        }

        $settings = EnrolmentMethods::selfSettings($this->course);

        $this->validate(['key' => [$settings['keyless'] ? 'nullable' : 'required', 'string', 'max:100']]);
        $this->limitTries('key');

        $key = Str::upper(trim($this->key));

        // One message for every reason, so it gives nothing away.
        if (Gate::denies('selfEnrol', [$this->course, $key])) {
            throw ValidationException::withMessages(['key' => __('That key did not work. Check it with your teacher.')]);
        }

        $added = Enrolments::add($this->course, Auth::user(), CourseRole::Student, [
            'method' => 'self',
            'ends_at' => $settings['duration_days'] ? now()->addDays($settings['duration_days']) : null,
        ]);

        if ($added && $group = EnrolmentMethods::groupFor($this->course, $key)) {
            Groups::add($group, [Auth::id()]);
        }

        if ($added && $settings['welcome']) {
            Auth::user()->unsetRelation('enrolments')->notify(new AddedToCourse($this->course, blank($settings['welcome_text']) ? null : strtr($settings['welcome_text'], [
                '{name}' => Auth::user()->name, '{course}' => $this->course->title,
            ])));
        }

        Flux::toast(variant: 'success', text: __('You have joined :course.', ['course' => $this->course->title]));
        $this->enter();
    }

    /** Read the course without joining it. */
    public function visit(): void
    {
        $this->authorize('seeInCatalogue', $this->course);
        abort_unless(Guests::welcome($this->course), 404);

        if (($password = Guests::password($this->course)) !== null) {
            $this->validate(['password' => ['required', 'string', 'max:100']]);
            $this->limitTries('password');

            if (! hash_equals($password, trim($this->password))) {
                throw ValidationException::withMessages(['password' => __('That password did not work.')]);
            }

            Guests::unlock($this->course);
        }

        $this->redirectRoute('courses.show', $this->course, navigate: true);
    }

    public function render(): View
    {
        $this->authorize('seeInCatalogue', $this->course);

        return view('livewire.courses.join-course', [
            'closed' => EnrolmentMethods::selfClosedBecause($this->course),
            'settings' => EnrolmentMethods::selfSettings($this->course),
            'guests' => Guests::welcome($this->course),
            'guestPassword' => Guests::password($this->course) !== null,
            'closedToMe' => $this->closedToMe(),
        ]);
    }

    /** Someone still listed in the course, but without access now, cannot join again: a teacher decides. Say why. */
    private function closedToMe(): ?string
    {
        $enrolment = Auth::user()->enrolments
            ->first(fn (Enrolment $enrolment) => $enrolment->course_id === $this->course->id && $enrolment->ended_at === null);

        return match (true) {
            $enrolment === null || $enrolment->isCurrent() => null,
            $enrolment->state() === 'suspended' => __('Your enrolment in this course is suspended.'),
            (bool) $enrolment->starts_at?->isFuture() => __('Your enrolment in this course starts on :date.', ['date' => LocalTime::display($enrolment->starts_at)]),
            (bool) $enrolment->ends_at?->isPast() => __('Your enrolment in this course ended on :date.', ['date' => LocalTime::display($enrolment->ends_at)]),
            default => __('Your enrolment in this course is not active now.'),
        };
    }

    /** Counted per person, not per course, so trying many courses does not give more guesses. */
    private function limitTries(string $field): void
    {
        if (RateLimiter::hit('join-course:'.Auth::id()) > 5) {
            throw ValidationException::withMessages([$field => __('Too many tries. Wait a minute, then try again.')]);
        }
    }

    private function enter(): void
    {
        $user = Auth::user()->unsetRelation('enrolments');

        // A course that has not started yet has only its card to show.
        $user->can('view', $this->course)
            ? $this->redirectRoute('courses.show', $this->course, navigate: true)
            : $this->redirectRoute('courses.index', navigate: true);
    }
}
