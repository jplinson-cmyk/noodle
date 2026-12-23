<?php

namespace App\Policies;

use App\Groups\Groups;
use App\Models\CalendarEvent;
use App\Models\Course;
use App\Models\Group;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class CalendarEventPolicy extends Policy
{
    /** Anyone keeps their own events. Course staff add events for the course and the groups they see, site staff add site events. */
    public function create(User $user, string $type, ?Course $course = null, ?Group $group = null): Response
    {
        return match ($type) {
            'user' => Response::allow(),
            'site' => $user->managesSite() ? Response::allow() : Response::deny(),
            'course' => $course && $user->canMark($course) ? Response::allow() : $this->refuse($user, $course),
            'group' => $course && $group?->course_id === $course->id && $user->canMark($course)
                && (! Groups::ownOnly($user, $course) || $user->groups->contains($group->id)) ? Response::allow() : $this->refuse($user, $course),
            default => Response::deny(),
        };
    }

    /** Imported events change only through their subscription. */
    public function update(User $user, CalendarEvent $event): Response
    {
        if ($event->type === 'user' && $event->user_id !== $user->getKey()) {
            return Response::denyAsNotFound();
        }

        return $event->subscription_id !== null
            ? Response::deny(__('This event comes from an imported calendar.'))
            : $this->create($user, $event->type, $event->course, $event->group);
    }

    public function delete(User $user, CalendarEvent $event): Response
    {
        return $this->update($user, $event);
    }
}
