<?php

namespace App\Policies;

use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class GradePolicy extends Policy
{
    public function view(User $user, Grade $grade): Response
    {
        $course = $this->inspect($user, 'view', $grade->gradeItem?->course);

        if ($course->denied()) {
            return $course;
        }

        $released = $grade->user_id === $user->getKey()
            && $grade->gradeItem->is_visible && ! $grade->is_hidden
            && $user->learnsIn($grade->gradeItem->course);

        return $released || $user->canMark($grade->gradeItem->course) ? Response::allow() : Response::denyAsNotFound();
    }

    /** With no mark yet, pass the item and the student: [Grade::class, $item, $student]. Nobody grades themselves. */
    public function update(User $user, Grade|GradeItem $on, ?User $student = null): Response
    {
        $course = $on instanceof Grade ? $on->gradeItem?->course : $on->course;
        $studentId = $on instanceof Grade ? $on->user_id : $student?->getKey();

        return $course && $user->canMark($course) && $studentId !== $user->getKey()
            ? Response::allow()
            : $this->refuse($user, $course);
    }
}
