<?php

namespace App\Livewire\Profile;

use App\Models\Course;
use App\Support\Navigation;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Every report the signed-in person may open: their own, those of courses they teach, and those of the site. */
#[Title('Reports')]
class Reports extends Component
{
    public function render(): View
    {
        $user = Auth::user();
        $link = fn (string $label, string $url) => ['label' => $label, 'url' => $url];

        return view('livewire.settings.preferences', [
            'title' => __('Reports'),
            'groups' => array_filter([
                __('Your reports') => collect([
                    $link(__('Grades overview'), route('grades.overview')),
                    $link(__('Browser sessions'), route('user.sessions')),
                ]),
                __('Course reports') => $user->courses()->orderBy('title')->get()
                    ->filter(fn (Course $course) => $user->can('viewReports', $course))
                    ->map(fn (Course $course) => $link($course->title, route('courses.reports', $course))),
                __('Site reports') => collect(Navigation::admin($user))->where('tab', 'Reports')
                    ->map(fn (array $item) => $link(__($item['label']), route($item['route']))),
            ], fn ($items) => $items->isNotEmpty()),
        ]);
    }
}
