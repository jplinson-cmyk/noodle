<div class="space-y-4">
    <x-page-header :title="$title" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => $title, 'url' => null]]" />

    <x-course-nav :course="$course" />

    <ul class="max-w-3xl divide-y divide-line rounded-md border border-line bg-surface">
        @foreach ($reports as $report)
            <li><a href="{{ route($report['route'], $course) }}" wire:navigate class="block px-4 py-3 text-accent-content hover:bg-sunk-strong hover:underline">{{ __($report['label']) }}</a></li>
        @endforeach
    </ul>
</div>
