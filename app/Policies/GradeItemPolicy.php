<?php

namespace App\Policies;

use App\Models\Course;
use App\Models\GradeItem;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class GradeItemPolicy extends Policy
{
    public function create(User $user, Course $course): Response
    {
        return $this->teaches($user, $course);
    }

    public function update(User $user, GradeItem $item): Response
    {
        return $this->teaches($user, $item->course);
    }

    public function delete(User $user, GradeItem $item): Response
    {
        return $this->teaches($user, $item->course);
    }

    private function teaches(User $user, ?Course $course): Response
    {
        return $course && $user->canTeach($course) ? Response::allow() : $this->refuse($user, $course);
    }
}
