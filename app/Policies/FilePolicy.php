<?php

namespace App\Policies;

use App\Models\Activity;
use App\Models\Badge;
use App\Models\BookChapter;
use App\Models\Course;
use App\Models\File;
use App\Models\GlossaryEntry;
use App\Models\Post;
use App\Models\Record;
use App\Models\Submission;
use App\Models\User;
use App\Models\WikiPage;
use App\Models\WorkshopSubmission;
use App\Personal\PrivateFiles;
use Illuminate\Auth\Access\Response;

/** A file follows the rules of the record it is attached to. */
class FilePolicy extends Policy
{
    public function view(User $user, File $file): Response
    {
        $owner = $file->attachable;

        return match (true) {
            $owner instanceof Course && $owner->trashed() => Response::denyAsNotFound(),
            $owner instanceof Course => $this->viewCover($user, $owner),
            $owner instanceof Activity, $owner instanceof BookChapter => $this->inspect($user, 'view', $owner),
            $owner instanceof Submission => $file->collection === 'feedback'
                ? $this->viewFeedback($user, $owner)
                : $this->inspect($user, 'view', $owner),
            $owner instanceof Post => $this->inspect($user, 'view', $owner),
            $owner instanceof WikiPage => $this->inspect($user, 'view', $owner),
            $owner instanceof GlossaryEntry => $this->inspect($user, 'view', $owner),
            $owner instanceof User => $this->viewPersonal($user, $owner, $file),
            $owner instanceof Badge => $this->inspect($user, 'view', $owner),
            $owner instanceof Record => $this->inspect($user, 'view', $owner),
            $owner instanceof WorkshopSubmission => $this->inspect($user, 'view', $owner),
            default => Response::denyAsNotFound(),
        };
    }

    public function delete(User $user, File $file): Response
    {
        $owner = $file->attachable;

        return match (true) {
            $owner instanceof Submission => $this->inspect($user, $file->collection === 'feedback' ? 'mark' : 'update', $owner),
            $owner instanceof WikiPage => $this->inspect($user, $file->uploaded_by === $user->getKey() ? 'update' : 'moderate', $owner),
            $owner instanceof Course, $owner instanceof Activity, $owner instanceof BookChapter, $owner instanceof Post => $this->inspect($user, 'update', $owner),
            default => Response::denyAsNotFound(),
        };
    }

    /** A picture shows wherever the person's profile may be seen. Private files are for their owner alone, not even an admin. */
    private function viewPersonal(User $user, User $owner, File $file): Response
    {
        return match ($file->collection) {
            'avatar' => $user->is($owner) || $this->inspect($user, 'viewProfile', $owner)->allowed(),
            PrivateFiles::COLLECTION => $user->is($owner),
            default => false,
        } ? Response::allow() : Response::denyAsNotFound();
    }

    private function viewCover(User $user, Course $course): Response
    {
        $listed = $this->inspect($user, 'seeInCatalogue', $course);

        return $listed->allowed() ? $listed : $this->inspect($user, 'view', $course);
    }

    /** Whoever may mark this work; the student once the mark is released, even if the activity is hidden later. */
    private function viewFeedback(User $user, Submission $submission): Response
    {
        $course = $this->inspect($user, 'view', $submission->activity?->course);

        if ($course->denied() || $this->inspect($user, 'mark', $submission)->allowed()) {
            return $course;
        }

        $item = $submission->activity->gradeItem;
        $grade = $item?->grades()->where('user_id', $user->getKey())->first();

        return $submission->isBy($user) && $submission->markIsFree() && $item?->is_visible
            && ($grade === null || $this->inspect($user, 'view', $grade)->allowed())
            ? Response::allow()
            : Response::denyAsNotFound();
    }
}
