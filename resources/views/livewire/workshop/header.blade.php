{{-- Title and tabs for the pages behind a workshop. Expects $activity and $here. Students get no tabs, the title leads back. --}}
@php
    $type = App\Activities\ActivityTypes::get('workshop');
    $section = $activity->section->parentActivity?->section ?? $activity->section;
    $tabs = [
        ['label' => $type->label(), 'url' => route('activities.show', $activity)],
        ...auth()->user()->can('update', $activity) ? [['label' => __('Settings'), 'url' => route('activities.edit', $activity)]] : [],
        ...auth()->user()->canMark($activity->course)
            ? array_map(fn (array $link) => $link + ['current' => $link['url'] === url()->current()], $type->staffLinks($activity)) : [],
    ];
@endphp

<x-page-header :title="$activity->title" :breadcrumbs="[
    ['label' => $activity->course->code, 'url' => route('courses.show', $activity->course)],
    ['label' => $section->title, 'url' => route('courses.show', [$activity->course, 'section' => $section->id])],
    ['label' => $activity->title, 'url' => route('activities.show', $activity)],
    ['label' => $here, 'url' => null],
]">
    <x-slot:icon><x-activity-icon :type="$type" /></x-slot:icon>
</x-page-header>

@if (count($tabs) > 1)
    <x-tabs :items="$tabs" :label="$activity->title" />
@endif
