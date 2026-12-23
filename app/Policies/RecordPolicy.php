<?php

namespace App\Policies;

use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Record;
use App\Models\RecordComment;
use App\Models\User;
use App\People\RoleSwitch;
use App\Records\Records;
use Illuminate\Auth\Access\Response;

/** Entries of a Database activity. Which entries a person can see is decided in Records::visible(). */
class RecordPolicy extends Policy
{
    public function view(User $user, Record $record): Response
    {
        $view = $this->inspect($user, 'view', $record->trashed() ? null : $record->activity);

        return $view->denied() || Records::visible($user, $record->activity)->whereKey($record->id)->exists()
            ? $view
            : Response::denyAsNotFound();
    }

    public function create(User $user, Activity $activity): Response
    {
        if (($staff = $this->moderate($user, $activity))->allowed()) {
            return $staff;
        }

        $contribute = $this->contribute($user, $activity);
        $most = $activity->recordSet?->max_entries;

        return match (true) {
            $contribute->denied() => $contribute,
            $most > 0 && Records::countBy($user, $activity) >= $most => Response::deny(__('You have added the most entries allowed here.')),
            Groups::mode($activity) !== 'none' && Groups::mine($user, $activity)->isEmpty() => Response::deny(__('You are not in a group, so you cannot add entries.')),
            default => $contribute,
        };
    }

    /** Change or delete an entry. */
    public function update(User $user, Record $record): Response
    {
        $view = $this->view($user, $record);

        if ($view->denied() || $this->moderate($user, $record->activity)->allowed()) {
            return $view;
        }

        $contribute = $this->contribute($user, $record->activity);

        return match (true) {
            $record->user_id !== $user->id => Response::deny(),
            $contribute->denied() => $contribute,
            ! Records::isChangeable($record, $record->activity->recordSet) => Response::deny(__('This entry is approved, so it can no longer be changed or deleted.')),
            default => $contribute,
        };
    }

    public function delete(User $user, Record $record): Response
    {
        return $this->update($user, $record);
    }

    public function comment(User $user, Record $record): Response
    {
        $view = $this->view($user, $record);

        return match (true) {
            $view->denied() => $view,
            ! $record->activity->recordSet->allows_comments => Response::deny(),
            $this->moderate($user, $record->activity)->allowed() => $view,
            default => $this->contribute($user, $record->activity),
        };
    }

    public function deleteComment(User $user, Record $record, RecordComment $comment): Response
    {
        return $comment->user_id === $user->id
            ? $this->comment($user, $record)
            : $this->moderate($user, $record->activity);
    }

    /** Approve, change and delete anyone's entries, import and export. Teachers and assistants. */
    public function moderate(User $user, Activity $activity): Response
    {
        $view = $this->inspect($user, 'view', $activity->recordSet ? $activity : null);

        return $view->denied() || $user->canMark($activity->course) ? $view : Response::deny();
    }

    /** A student may add or change something here at this moment. */
    public function contribute(User $user, Activity $activity): Response
    {
        $open = $this->inspect($user, 'participate', $activity->recordSet ? $activity : null);

        return match (true) {
            $open->denied() => $open,
            RoleSwitch::current($user, $activity->course) !== null => Response::deny(__('You are trying out another role, so nothing you add would be saved.')),
            $activity->recordSet->isReadOnly() => Response::deny(__('Entries can only be read at the moment.')),
            default => $open,
        };
    }
}
