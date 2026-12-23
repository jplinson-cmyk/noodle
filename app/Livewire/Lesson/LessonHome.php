<?php

namespace App\Livewire\Lesson;

use App\Groups\Groups;
use App\Lesson\Attempts;
use App\Models\Activity;
use App\Models\LessonAttempt;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Shown on the activity page: start, go on, or look back at finished attempts. */
class LessonHome extends Component
{
    #[Locked]
    public Activity $activity;

    public string $password = '';

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
    }

    public function start(): void
    {
        $user = Auth::user();
        Attempts::isPreview($this->activity, $user) || Gate::authorize('participate', $this->activity);
        abort_unless(Attempts::current($this->activity, $user) || Attempts::mayStart($this->activity, $user), 403);
        $this->checkPassword();

        Attempts::start($this->activity, $user);
        $this->redirect(route('lesson.play', $this->activity), navigate: true);
    }

    public function restart(): void
    {
        Attempts::isPreview($this->activity, Auth::user()) || Gate::authorize('participate', $this->activity);

        if ($attempt = Attempts::current($this->activity, Auth::user())) {
            Attempts::restart($attempt);
            $this->redirect(route('lesson.play', $this->activity), navigate: true);
        }
    }

    public function render(): View
    {
        $user = Auth::user();
        $lesson = $this->activity->lesson;
        $staff = $user->canMark($this->activity->course);
        $current = $staff ? null : Attempts::current($this->activity, $user);
        $counted = LessonAttempt::where('activity_id', $this->activity->id)->where('is_preview', false);

        return view('livewire.lesson.lesson-home', [
            'lesson' => $lesson,
            'staff' => $staff,
            'pages' => $lesson->pages()->count(),
            'current' => $current,
            'attempts' => $staff ? collect() : Attempts::finished($this->activity, $user),
            'attemptCount' => $staff ? Groups::limit($counted, $user, $this->activity)->whereNotNull('finished_at')->count() : 0,
            'showsScore' => ! $staff && Attempts::showsScore($this->activity, $user),
            'mayStart' => ! $current && Attempts::mayStart($this->activity, $user)
                && ($staff || Attempts::isPreview($this->activity, $user) || Gate::allows('participate', $this->activity)),
            'needsPassword' => $lesson->password !== null && ! Attempts::isPreview($this->activity, $user),
        ]);
    }

    private function checkPassword(): void
    {
        $password = $this->activity->lesson->password;

        if ($password === null || Attempts::isPreview($this->activity, Auth::user()) || Attempts::current($this->activity, Auth::user())) {
            return;
        }

        $key = 'lesson-password:'.$this->activity->id.':'.Auth::id();

        if (RateLimiter::tooManyAttempts($key, 5)) {
            throw ValidationException::withMessages(['password' => __('Too many tries. Wait a minute and try again.')]);
        }

        if (! hash_equals($password, $this->password)) {
            RateLimiter::hit($key);

            throw ValidationException::withMessages(['password' => __('That password is not right.')]);
        }

        RateLimiter::clear($key);
    }
}
