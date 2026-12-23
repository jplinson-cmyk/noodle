<?php

namespace App\Policies;

use App\Enums\Availability;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Models\Course;
use App\Models\User;
use App\People\RoleSwitch;
use App\Personal\OwnDates;
use App\Quizzes\Taking\Limits;
use App\Support\LocalTime;
use Illuminate\Auth\Access\Response;

class ActivityPolicy extends Policy
{
    public function view(User $user, Activity $activity): Response
    {
        if ($activity->trashed()) {
            return Response::denyAsNotFound();
        }

        $course = $this->inspect($user, 'view', $activity->course);

        if ($course->denied() || $user->canMark($activity->course)) {
            return $course;
        }

        return match ($activity->availability($user)) {
            Availability::Hidden => Response::denyAsNotFound(),
            Availability::NotYetOpen => $activity->readsEarly() ? Response::allow() : Response::deny(
                __('This opens on :date.', ['date' => LocalTime::display(OwnDates::of($user)->apply(clone $activity)->opens_at, $user)])
            ),
            Availability::Restricted => Response::deny(
                __('Not available unless: :reasons', ['reasons' => implode(' ', $activity->access($user)->reasons)])
            ),
            Availability::Open, Availability::Closed => Response::allow(),
        };
    }

    public function create(User $user, Course $course): Response
    {
        return $user->canTeach($course) ? Response::allow() : $this->refuse($user, $course);
    }

    /** Includes the activity's questions. */
    public function update(User $user, Activity $activity): Response
    {
        return $activity->trashed() ? Response::denyAsNotFound() : $this->teaches($user, $activity);
    }

    public function delete(User $user, Activity $activity): Response
    {
        return $this->teaches($user, $activity);
    }

    public function restore(User $user, Activity $activity): Response
    {
        return $this->teaches($user, $activity);
    }

    /** Submit work, start an attempt, post. Only learners do these. */
    public function participate(User $user, Activity $activity): Response
    {
        $view = $this->view($user, $activity);

        if ($view->denied()) {
            return $view;
        }

        return $user->learnsIn($activity->course) && $activity->availability($user) === Availability::Open
            ? Response::allow()
            : Response::deny(__('This is closed for new work.'));
    }

    /** Start or go on with a quiz, by this student's own dates. Nobody trying out the student role leaves an attempt behind. */
    public function attempt(User $user, Activity $activity): Response
    {
        $view = $this->view($user, $activity);

        if ($view->denied()) {
            return $view;
        }

        $course = $activity->course;
        $open = $activity->type === 'quiz' && $user->learnsIn($course) && ! $course->hasEnded() && RoleSwitch::current($user, $course) === null;
        $limits = $open ? Limits::for($activity, $user) : null;

        return $limits && ! $limits->notYetOpen() && ! $limits->closed()
            ? Response::allow()
            : Response::deny(__('This is closed for new work.'));
    }

    /** The manual tick. */
    public function complete(User $user, Activity $activity): Response
    {
        $view = $this->view($user, $activity);

        if ($view->denied()) {
            return $view;
        }

        return $user->learnsIn($activity->course) && $activity->completion_rule === CompletionRule::Manual
            ? Response::allow()
            : Response::deny();
    }

    private function teaches(User $user, Activity $activity): Response
    {
        return $activity->course && $user->canTeach($activity->course)
            ? Response::allow()
            : $this->refuse($user, $activity);
    }
}
