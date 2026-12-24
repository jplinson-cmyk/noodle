<?php

namespace Addons\Levels\Livewire;

use Addons\Levels\Models\CourseRules;
use Addons\Levels\Points;
use App\Models\Course;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

/** The dashboard block: the person's level in each course that gives points. */
class Block extends Component
{
    public function render(): View
    {
        $user = Auth::user()->loadMissing('enrolments');
        $rules = CourseRules::where('is_on', true)->whereIn('course_id', $user->enrolments->pluck('course_id'))->get()->keyBy('course_id');
        $points = Points::of($user, $rules->keys()->all());

        return view('levels::livewire.block', [
            'courses' => Course::whereKey($points->keys())->orderBy('title')->get()->filter(fn (Course $course) => $user->can('view', $course)),
            'standings' => $points->map(fn (int $own, int $id) => $rules[$id]->standing($own)),
        ]);
    }
}
