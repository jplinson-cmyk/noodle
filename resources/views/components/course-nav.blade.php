{{-- Put it straight after the page header of a course page. --}}
@props(['course'])

@php
    $items = array_map(fn (array $item) => [
        'label' => __($item['label']),
        'url' => route($item['route'], $course),
        'current' => request()->routeIs($item['route'], ...(array) ($item['active'] ?? [])),
        'more' => $item['more'] ?? false,
    ], \App\Support\Navigation::course($course, auth()->user()));
@endphp

<x-tabs :items="$items" :label="__('Course')" {{ $attributes }} />
