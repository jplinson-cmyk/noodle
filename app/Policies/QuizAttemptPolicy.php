<?php

namespace App\Policies;

use App\Enums\AttemptStatus;
use App\Groups\Groups;
use App\Models\QuizAttempt;
use App\Models\User;
use App\Quizzes\Attempts;
use App\Quizzes\Taking\Shown;
use Illuminate\Auth\Access\Response;

class QuizAttemptPolicy extends Policy
{
    public function view(User $user, QuizAttempt $attempt): Response
    {
        $activity = $this->inspect($user, 'view', $attempt->activity);

        if ($activity->denied()) {
            return $activity;
        }

        return $this->owns($user, $attempt) || $this->marks($user, $attempt)
            ? Response::allow()
            : Response::denyAsNotFound();
    }

    public function update(User $user, QuizAttempt $attempt): Response
    {
        return $this->runs($user, $attempt) && (Attempts::endsAt($attempt)?->isFuture() ?? true)
            ? $this->inspect($user, 'attempt', $attempt->activity)
            : $this->refuse($user, $attempt->activity);
    }

    /** Still possible in the grace period, when answers can no longer change. */
    public function submit(User $user, QuizAttempt $attempt): Response
    {
        return $this->runs($user, $attempt) && (Attempts::deadline($attempt)?->isFuture() ?? true)
            ? $this->inspect($user, 'view', $attempt->activity)
            : $this->refuse($user, $attempt->activity);
    }

    /** Opening the review page. Which parts of it a student sees is up to Shown. */
    public function review(User $user, QuizAttempt $attempt): Response
    {
        $view = $this->view($user, $attempt);

        if ($view->denied() || $user->canMark($attempt->activity->course)) {
            return $view;
        }

        $allowed = $attempt->status !== AttemptStatus::InProgress && Shown::to($user, $attempt)['attempt'];

        return $allowed ? Response::allow() : Response::deny(__('The answers are not available yet.'));
    }

    /** Nobody marks themselves, and an abandoned attempt never counts, so it gets no marks. */
    public function mark(User $user, QuizAttempt $attempt): Response
    {
        return $attempt->activity?->course
            && $this->marks($user, $attempt)
            && $attempt->user_id !== $user->getKey()
            && $attempt->status !== AttemptStatus::Abandoned
                ? Response::allow()
                : $this->refuse($user, $attempt->activity);
    }

    /** Staff who may see this student's work: in separate groups an assistant only reaches their own groups. */
    private function marks(User $user, QuizAttempt $attempt): bool
    {
        return $user->canMark($attempt->activity->course) && Groups::reaches($user, $attempt->user, $attempt->activity);
    }

    private function runs(User $user, QuizAttempt $attempt): bool
    {
        return $attempt->status === AttemptStatus::InProgress && $attempt->activity !== null && $this->owns($user, $attempt);
    }

    private function owns(User $user, QuizAttempt $attempt): bool
    {
        return $attempt->user_id === $user->getKey() && $user->learnsIn($attempt->activity->course);
    }
}
