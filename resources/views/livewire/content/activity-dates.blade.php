{{-- Needs $activity, $extension (a personal deadline or null), $late and $hideClosing. --}}
@php $overdue = $late && ! $extension && $activity->due_at?->isPast(); @endphp

<div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
    @if ($activity->opens_at)
        <span><strong>{{ $activity->opens_at->isFuture() ? __('Opens:') : __('Opened:') }}</strong> <x-datetime :value="$activity->opens_at" /></span>
    @endif
    @if ($activity->due_at)
        <span @class(['text-danger-strong' => $overdue])><strong>{{ $overdue ? __('Overdue. Due:') : __('Due:') }}</strong> <x-datetime :value="$activity->due_at" /></span>
    @endif
    @if ($extension)
        <span><strong>{{ __('Your extended deadline:') }}</strong> <x-datetime :value="$extension" /></span>
    @endif
    @if ($activity->closes_at && ! $extension && ! $hideClosing)
        <span><strong>{{ $activity->closes_at->isPast() ? __('Closed:') : __('Closes:') }}</strong> <x-datetime :value="$activity->closes_at" /></span>
    @endif
</div>
