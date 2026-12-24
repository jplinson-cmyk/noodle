<div>
    @include('livewire.activities.header', ['heading' => $user->name])

    <div class="space-y-6">
        <p><a href="{{ route('checklist.overview', $activity) }}" wire:navigate class="inline-flex min-h-11 items-center gap-1 text-accent-content hover:underline"><flux:icon.chevron-left variant="mini" class="rtl:rotate-180" aria-hidden="true" />{{ __('All students') }}</a></p>

        @if ($items->isEmpty())
            <x-empty-state icon="check-circle" :title="__('This list has no items yet')" />
        @else
            @if ($progress['all'])
                <div role="status">
                    <x-progress :value="100 * $progress['done'] / $progress['all']" :label="__(':done of :all done', $progress)" />
                </div>
            @endif
            @if ($list->who_ticks === 'student')
                <p class="text-muted">{{ __('Students tick this list themselves. In its settings a teacher can choose to tick it for them.') }}</p>
            @elseif ($list->who_ticks === 'both')
                <p class="text-muted">{{ __('The student ticks too, but only your tick counts as done.') }}</p>
            @endif

            @include('checklist::items', ['reader' => 'staff', 'level' => 3])
        @endif
    </div>
</div>
