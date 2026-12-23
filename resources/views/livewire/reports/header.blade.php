{{-- Title, course tabs, the jump menu and, when $groups is not empty and $withGroups is set, the group menu. --}}
<x-page-header :title="$title" :breadcrumbs="[
    ['label' => __('My courses'), 'url' => route('my.courses')],
    ['label' => $course->code, 'url' => route('courses.show', $course)],
    ['label' => __('Reports'), 'url' => route('courses.reports', $course)],
    ['label' => $title, 'url' => null],
]">
    <x-slot:actions>
        <flux:dropdown position="bottom" align="end">
            <flux:button icon:trailing="chevron-down">{{ __('Go to another report') }}</flux:button>
            <flux:menu>
                @foreach (App\Support\Navigation::courseReports($course, auth()->user()) as $report)
                    <flux:menu.item :href="route($report['route'], $course)" wire:navigate>{{ __($report['label']) }}</flux:menu.item>
                @endforeach
            </flux:menu>
        </flux:dropdown>
    </x-slot:actions>
</x-page-header>

<x-course-nav :course="$course" />
