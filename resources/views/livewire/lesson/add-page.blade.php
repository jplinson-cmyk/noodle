{{-- The menu that adds a page after $after (a page id, or null for the top). --}}
<flux:dropdown>
    <flux:button size="sm" variant="ghost" icon="plus" :aria-label="$label">{{ __('Add a page here') }}</flux:button>
    <flux:menu>
        @foreach ($types as $key => $name)
            <flux:menu.item :href="route('lesson.pages.create', array_filter(['activity' => $activity, 'type' => $key, 'after' => $after]))" wire:navigate>{{ $name }}</flux:menu.item>
        @endforeach
    </flux:menu>
</flux:dropdown>
