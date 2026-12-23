<?php

namespace App\People;

use App\Messages\Conversations;
use App\Models\Course;
use App\Models\User;
use App\Notifications\People\CourseNote;
use Flux\Flux;
use Illuminate\Support\Facades\Auth;

/** "Send a message" to the people ticked in a list. Callers pick the people from a list the sender may see. */
final class BulkMessage
{
    public const RULES = ['required', 'string', 'max:4000'];

    /** @param  list<int>  $userIds */
    public static function send(Course $course, array $userIds, string $text): void
    {
        $from = Auth::user();
        $people = User::whereKey($userIds)->whereKeyNot($from->id)->whereNull('suspended_at')->whereNull('erased_at')->get();

        foreach ($people as $person) {
            Conversations::enabled()
                ? Conversations::send(Conversations::between($from, $person), $from, $text)
                : $person->notify(new CourseNote($course, $from, $text));
        }

        Flux::modal('selected-message')->close();
        Flux::toast(variant: 'success', text: trans_choice('{1}Message sent to 1 person.|[0,*]Message sent to :count people.', $people->count()));
    }
}
