{{-- The top of the pages under Results: title, quiz tabs, the menu of reports and the group menu. Needs $activity and $heading. --}}
@use('App\Quizzes\QuizType')
@php
    $reports = [
        'quizzes.reports' => __('Grades'),
        'quizzes.reports.responses' => __('Responses'),
        'quizzes.reports.statistics' => __('Statistics'),
        'quizzes.reports.manual' => __('Manual grading'),
    ];
    $results = route('quizzes.reports', $activity);
@endphp

<x-page-header :title="$activity->title" :breadcrumbs="[
    ['label' => $activity->course->code, 'url' => route('courses.show', $activity->course)],
    ['label' => $activity->title, 'url' => route('activities.show', $activity)],
    ['label' => __('Results'), 'url' => $results],
    ['label' => $heading, 'url' => null],
]" />

<x-tabs :label="__('Quiz')" :items="array_map(fn (array $tab) => [...$tab, 'current' => $tab['url'] === $results], QuizType::tabs($activity))" />

<div class="mb-4 flex flex-wrap items-center gap-3">
    <h2 class="text-2xl/7 font-bold">{{ $heading }}</h2>
    <flux:dropdown>
        <flux:button icon:trailing="chevron-down">{{ __('Other reports') }}</flux:button>
        <flux:menu>
            @foreach ($reports as $name => $label)
                <flux:menu.item :href="route($name, $activity)" wire:navigate :aria-current="$label === $heading ? 'page' : null">{{ $label }}</flux:menu.item>
            @endforeach
        </flux:menu>
    </flux:dropdown>
</div>

@include('livewire.groups.picker')
