{{-- The group menu for a component that uses App\Groups\PicksGroup. Expects $activity. --}}
@php
    $groupMode = \App\Groups\Groups::mode($activity);
    $groupChoices = \App\Groups\Groups::choices(auth()->user(), $activity);
@endphp

@if ($groupMode !== 'none')
    @if ($groupChoices->isEmpty() && $groupMode === 'separate' && ! auth()->user()->canTeach($activity->course))
        <p class="mb-4 text-muted">{{ __('You are not in a group.') }}</p>
    @elseif ($groupChoices->isNotEmpty())
        <div class="mb-4 max-w-xs">
            <flux:select wire:model.live="group" :label="__(\App\Groups\Groups::MODES[$groupMode])">
                <flux:select.option value="">{{ auth()->user()->canTeach($activity->course) || $groupMode === 'visible' ? __('All participants') : __('All my groups') }}</flux:select.option>
                @foreach ($groupChoices as $choice)
                    <flux:select.option :value="$choice->id">{{ $choice->name }}</flux:select.option>
                @endforeach
            </flux:select>
        </div>
    @endif
@endif
