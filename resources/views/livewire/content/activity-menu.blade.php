{{-- On the course page and in the course index. Needs $activity and $course. $onPage is false where the "Move" dialog is not on the page. --}}
@php
    $isSubsection = $activity->type === App\Content\SubsectionType::KEY;
    $kind = App\Activities\ActivityTypes::for($activity);
    $missing = $kind instanceof App\Activities\MissingType; // its settings cannot be shown or copied
@endphp

<flux:dropdown align="end">
    <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Options for :title', ['title' => $activity->title])" />
    <flux:menu>
        @unless ($missing)
            <flux:menu.item icon="cog-6-tooth" :href="route('activities.edit', $activity)" wire:navigate>{{ __('Edit settings') }}</flux:menu.item>
        @endunless
        @if ($onPage ?? true)
            <flux:menu.item icon="arrows-up-down" data-dialog wire:click="openMove('activity', {{ $activity->id }})">{{ __('Move') }}</flux:menu.item>
        @endif
        @unless ($isSubsection)
            @if ($activity->indent < 5)
                <flux:menu.item icon="arrow-right" wire:click="indentActivity({{ $activity->id }}, 1)">{{ __('Move right') }}</flux:menu.item>
            @endif
            @if ($activity->indent > 0)
                <flux:menu.item icon="arrow-left" wire:click="indentActivity({{ $activity->id }}, -1)">{{ __('Move left') }}</flux:menu.item>
            @endif
        @endunless
        <flux:menu.item :icon="$activity->is_visible ? 'eye-slash' : 'eye'" wire:click="toggleActivity({{ $activity->id }})">{{ $activity->is_visible ? __('Hide') : __('Show') }}</flux:menu.item>
        @unless ($missing)
            <flux:menu.item icon="document-duplicate" wire:click="duplicateActivity({{ $activity->id }})">{{ __('Duplicate') }}</flux:menu.item>
        @endunless
        @unless ($course->group_mode_forced || ! $kind->usesGroups())
            <flux:menu.submenu :heading="__('Group mode')" icon="user-group">
                @foreach (['none' => __('No groups'), 'separate' => __('Separate groups'), 'visible' => __('Visible groups')] as $mode => $label)
                    <flux:menu.item :icon="($activity->group_mode ?? 'none') === $mode ? 'check' : null" wire:click="groupActivity({{ $activity->id }}, '{{ $mode }}')">{{ $label }}</flux:menu.item>
                @endforeach
            </flux:menu.submenu>
        @endunless
        @include('livewire.content.copy-link', ['url' => $isSubsection ? route('courses.show', $course).'#activity-'.$activity->id : route('activities.show', $activity)])
        <flux:menu.separator />
        <flux:menu.item icon="trash" variant="danger" wire:click="deleteActivity({{ $activity->id }})"
            wire:confirm="{{ __('Delete :title? You can restore it later.', ['title' => $activity->title]) }}">{{ __('Delete') }}</flux:menu.item>
    </flux:menu>
</flux:dropdown>
