{{-- The top of every page that belongs to one activity of these types. Needs $activity. Optional: $heading. --}}
@php
    $kind = App\Activities\ActivityTypes::get($activity->type);
    $section = $activity->section->parentActivity?->section ?? $activity->section;
    $here = request()->url();
    $links = auth()->user()->canMark($activity->course) ? [
        ['label' => $kind->label(), 'url' => route('activities.show', $activity)],
        ...auth()->user()->can('update', $activity) ? [['label' => __('Settings'), 'url' => route('activities.edit', $activity)]] : [],
        ...$kind->staffLinks($activity),
    ] : [];
    // A page below a tab, such as "Add page" of a lesson, belongs to that tab. Any other, such as one discussion, to the first.
    $current = collect($links)->pluck('url')->filter(fn (string $url) => str_starts_with("$here/", "$url/"))->sortBy(fn (string $url) => strlen($url))->last() ?? $links[0]['url'] ?? null;
@endphp

<x-page-header :title="$activity->title" :breadcrumbs="[
    ['label' => $activity->course->code, 'url' => route('courses.show', $activity->course)],
    ['label' => $section->title, 'url' => route('courses.show', [$activity->course, 'section' => $section->id])],
    ['label' => $activity->title, 'url' => route('activities.show', $activity)],
    ...isset($heading) ? [['label' => $heading, 'url' => null]] : [],
]">
    <x-slot:icon><x-activity-icon :type="$kind" /></x-slot:icon>
</x-page-header>

@if ($links)
    <x-tabs :label="__('Activity')" :items="array_map(fn (array $link) => $link + ['current' => $link['url'] === $current], $links)" />
@endif

@isset($heading)
    <h2 class="mb-4 text-2xl/7 font-bold wrap-anywhere">{{ $heading }}</h2>
@endisset
