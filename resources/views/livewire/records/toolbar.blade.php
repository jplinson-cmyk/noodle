{{-- List or single view, add an entry, and more for staff. Expects $activity, $fields, $single, $canAdd and $staff. --}}
<div class="flex flex-wrap items-center justify-between gap-3">
    <nav aria-label="{{ __('View') }}">
        <ul class="flex gap-1">
            <li><a href="{{ route('activities.show', $activity) }}" wire:navigate class="pill" @if (! $single) aria-current="page" @endif>{{ __('List view') }}</a></li>
            <li><a href="{{ route('records.single', $activity) }}" wire:navigate class="pill" @if ($single) aria-current="page" @endif>{{ __('Single view') }}</a></li>
        </ul>
    </nav>
    <div class="flex flex-wrap gap-2">
        @if ($staff)
            <flux:dropdown position="bottom" align="end">
                <flux:button icon:trailing="chevron-down">{{ __('Actions') }}</flux:button>
                <flux:menu>
                    <flux:menu.item icon="arrow-up-tray" :href="route('records.import', $activity)" wire:navigate>{{ __('Import entries') }}</flux:menu.item>
                    <flux:menu.item icon="arrow-down-tray" :href="route('records.export', $activity)">{{ __('Export entries') }}</flux:menu.item>
                </flux:menu>
            </flux:dropdown>
        @endif
        @if ($canAdd && $fields->isNotEmpty())
            <flux:button variant="primary" icon="plus" :href="route('records.create', $activity)" wire:navigate>{{ __('Add entry') }}</flux:button>
        @endif
    </div>
</div>
