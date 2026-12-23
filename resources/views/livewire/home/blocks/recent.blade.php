<x-block :title="__('Recently accessed items')">
    @if ($activities->isEmpty())
        <div class="flex flex-col items-center gap-3 py-4 text-center text-muted">
            <flux:icon.clock class="size-10" aria-hidden="true" />
            <p>{{ __('No recent items') }}</p>
        </div>
    @else
        <div class="@container">
            <ul class="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
                @foreach ($activities as $activity)
                    <li class="relative flex items-center gap-3 rounded-md border border-line bg-surface p-3 focus-within:border-accent hover:bg-sunk">
                        <x-activity-icon :type="$activity->type" size="40" />
                        <div class="min-w-0">
                            <a href="{{ route('activities.show', $activity) }}" wire:navigate class="line-clamp-2 font-medium wrap-anywhere text-accent-content after:absolute after:inset-0 after:rounded-md hover:underline">{{ $activity->title }}</a>
                            <p class="truncate text-sm text-muted">{{ $activity->course->title }}</p>
                        </div>
                    </li>
                @endforeach
            </ul>
        </div>
    @endif
</x-block>
