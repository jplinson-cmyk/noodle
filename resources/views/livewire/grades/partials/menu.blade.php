{{-- The menu that switches between gradebook pages. It names the page, so it holds the h2. --}}
@php
    $manages = auth()->user()->can('create', [App\Models\GradeItem::class, $course]);
    $pages = array_filter([
        __('View') => [
            'grades.course' => __('Grader report'),
            'grades.history' => __('Grade history'),
            'grades.summary' => __('Grade summary'),
            'grades.outcomes' => __('Learning outcomes'),
            'grades.single' => __('Single view'),
            'grades.user' => __('User report'),
        ],
        __('Setup') => $manages ? [
            'grades.setup' => __('Gradebook setup'),
            'grades.letters' => __('Grade letters'),
            'grades.scales' => __('Scales'),
        ] : [],
        __('More') => ($manages ? ['grades.import' => __('Import')] : []) + ['grades.export.options' => __('Export')],
    ]);
@endphp

<div>
    <h2 class="sr-only">{{ $heading }}</h2>
    <flux:dropdown>
        <flux:button icon:trailing="chevron-down" :aria-label="__(':page. Open another gradebook page', ['page' => $heading])">{{ $heading }}</flux:button>
        <flux:menu>
            @foreach ($pages as $group => $links)
                <flux:menu.group :heading="$group">
                    @foreach ($links as $route => $label)
                        <flux:menu.item :href="route($route, $course)" wire:navigate :aria-current="$label === $heading ? 'page' : null">{{ $label }}</flux:menu.item>
                    @endforeach
                </flux:menu.group>
            @endforeach
        </flux:menu>
    </flux:dropdown>
</div>
