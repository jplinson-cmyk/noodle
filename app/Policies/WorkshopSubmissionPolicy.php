<?php

namespace App\Policies;

use App\Enums\WorkshopPhase;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\User;
use App\Models\WorkshopSubmission;
use App\People\RoleSwitch;
use App\Workshop\Submissions;
use Illuminate\Auth\Access\Response;

class WorkshopSubmissionPolicy extends Policy
{
    public function view(User $user, WorkshopSubmission $submission): Response
    {
        $activity = $submission->activity;
        $view = $this->inspect($user, 'view', $activity);

        if ($view->denied()) {
            return $view;
        }

        $workshop = $submission->workshop;

        $seen = match (true) {
            $user->canMark($activity->course) => $submission->isExample() || Groups::reaches($user, $submission->user, $activity),
            ! $user->learnsIn($activity->course) => false,
            $submission->isExample() => $workshop->examples_mode !== 'off' && $workshop->phase !== WorkshopPhase::Setup,
            $submission->user_id === $user->id => true,
            default => $this->allocated($user, $submission)
                || ($workshop->phase === WorkshopPhase::Closed && $submission->is_published && Groups::reaches($user, $submission->user, $activity)),
        };

        return $seen ? Response::allow() : Response::denyAsNotFound();
    }

    /** Send one's own work for the first time. */
    public function create(User $user, Activity $activity): Response
    {
        $workshop = $activity->workshop;
        $participate = $this->inspect($user, 'participate', $activity);

        return match (true) {
            $workshop === null => Response::denyAsNotFound(),
            $participate->denied() => $participate,
            RoleSwitch::current($user, $activity->course) !== null => Response::deny(__('You are trying out a role, so nothing is saved.')),
            $workshop->phase === WorkshopPhase::Submission && ! Submissions::started($workshop) => Response::deny(__('Handing in has not started yet.')),
            ! Submissions::takesNew($workshop) => Response::deny(__('Work cannot be handed in now.')),
            Submissions::own($activity, $user) !== null => Response::deny(__('You have already handed in your work.')),
            $workshop->examples_mode === 'before_submission' && Submissions::untriedExamples($workshop, $user) > 0 => Response::deny(__('Assess the example work first.')),
            default => Response::allow(),
        };
    }

    public function update(User $user, WorkshopSubmission $submission): Response
    {
        if ($submission->isExample()) {
            return $this->inspect($user, 'update', $submission->activity);
        }

        return $submission->user_id === $user->id && Submissions::takesChanges($submission->workshop)
            ? $this->inspect($user, 'participate', $submission->activity)
            : $this->refuse($user, $submission->activity);
    }

    /** Own work can be taken back until someone has assessed it. */
    public function delete(User $user, WorkshopSubmission $submission): Response
    {
        return $submission->isExample() || $submission->assessments()->whereNotNull('assessed_at')->doesntExist()
            ? $this->update($user, $submission)
            : $this->refuse($user, $submission->activity);
    }

    /** Fill in, or change, one's own assessment of this submission. */
    public function assess(User $user, WorkshopSubmission $submission): Response
    {
        $activity = $submission->activity;
        $view = $this->view($user, $submission);

        if ($view->denied()) {
            return $view;
        }

        $workshop = $submission->workshop;
        $phase = $workshop->phase;

        if ($user->canMark($activity->course)) {
            return match (true) {
                $submission->isExample() => $phase === WorkshopPhase::Closed ? Response::deny() : $this->inspect($user, 'update', $activity),
                $submission->user_id === $user->id => Response::deny(__('You cannot mark your own work.')),
                default => in_array($phase, [WorkshopPhase::Assessment, WorkshopPhase::Evaluation], true) ? Response::allow() : Response::deny(__('Work cannot be assessed in this phase.')),
            };
        }

        $participate = $this->inspect($user, 'participate', $activity);

        return match (true) {
            $participate->denied() => $participate,
            RoleSwitch::current($user, $activity->course) !== null => Response::deny(__('You are trying out a role, so nothing is saved.')),
            $submission->isExample() => in_array($phase, [WorkshopPhase::Submission, WorkshopPhase::Assessment], true)
                && $submission->assessments()->where('weight', '>', 0)->exists() ? Response::allow() : Response::deny(__('This example cannot be assessed now.')),
            $phase !== WorkshopPhase::Assessment => Response::deny(__('Work cannot be assessed in this phase.')),
            ! $this->allocated($user, $submission) => Response::denyAsNotFound(),
            (bool) $workshop->assess_from?->isFuture() => Response::deny(__('Assessing has not started yet.')),
            (bool) $workshop->assess_until?->isPast() => Response::deny(__('The deadline for assessing has passed.')),
            $workshop->examples_mode === 'before_assessment' && Submissions::untriedExamples($workshop, $user) > 0 => Response::deny(__('Assess the example work first.')),
            default => Response::allow(),
        };
    }

    /** Change either grade by hand, write to the people involved and publish the work. */
    public function evaluate(User $user, WorkshopSubmission $submission): Response
    {
        $view = $this->view($user, $submission);

        return match (true) {
            $view->denied() => $view,
            default => ! $submission->isExample() && $submission->user_id !== $user->id && $user->canMark($submission->activity->course)
                && $submission->workshop->phase === WorkshopPhase::Evaluation ? Response::allow() : Response::deny(),
        };
    }

    /** Someone who assesses this work, once assessing has begun. */
    private function allocated(User $user, WorkshopSubmission $submission): bool
    {
        return ! in_array($submission->workshop->phase, [WorkshopPhase::Setup, WorkshopPhase::Submission], true)
            && $submission->assessments()->where('user_id', $user->id)->exists();
    }
}
