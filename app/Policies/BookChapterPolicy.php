<?php

namespace App\Policies;

use App\Models\BookChapter;
use App\Models\User;
use App\Resources\Chapters;
use Illuminate\Auth\Access\Response;

/** A chapter follows its book; a hidden one does not exist for students. */
class BookChapterPolicy extends Policy
{
    public function view(User $user, BookChapter $chapter): Response
    {
        $view = $this->inspect($user, 'view', $chapter->activity);

        return $view->denied() || $user->canMark($chapter->activity->course)
            || Chapters::outline($chapter->activity->book, staff: false)->has($chapter->id)
                ? $view
                : Response::denyAsNotFound();
    }

    public function update(User $user, BookChapter $chapter): Response
    {
        return $this->inspect($user, 'update', $chapter->activity);
    }
}
