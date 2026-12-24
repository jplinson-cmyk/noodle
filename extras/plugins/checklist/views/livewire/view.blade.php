<div class="space-y-6">
    @if ($items->isEmpty())
        <x-empty-state icon="check-circle" :title="__('This list has no items yet')">
            @can('update', $activity)
                <x-slot:actions><flux:button :href="route('activities.edit', $activity)" wire:navigate>{{ __('Add items') }}</flux:button></x-slot:actions>
            @endcan
        </x-empty-state>
    @else
        @if ($learner)
            @if ($progress['all'])
                <div role="status" class="space-y-3">
                    <x-progress :value="100 * $progress['done'] / $progress['all']" :label="__(':done of :all done', $progress)" />
                    @if ($progress['done'] === $progress['all'])
                        <x-alert tone="success" role="none">{{ __('You have done everything on this list that you must do.') }}</x-alert>
                    @endif
                </div>
            @endif
            @if ($list->who_ticks === 'teacher')
                <p class="text-muted">{{ __('Your teacher ticks this list for you.') }}</p>
            @elseif ($list->who_ticks === 'both')
                <p class="text-muted">{{ __('Tick what you have done. Your teacher then ticks it too, and only that counts as done.') }}</p>
            @endif
        @endif

        @include('checklist::items', ['reader' => $learner ? 'student' : null, 'level' => 2])
    @endif
</div>
