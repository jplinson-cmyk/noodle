{{-- On the course page and in the course index. Needs $section, $isGeneral, $course and $url. $onPage is false where the dialogs are not on the page. --}}
<flux:dropdown align="end">
    <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Options for section :title', ['title' => $section->title])" />
    <flux:menu>
        @if ($onPage ?? true)
            <flux:menu.item icon="cog-6-tooth" data-dialog wire:click="editSection({{ $section->id }})">{{ __('Edit settings') }}</flux:menu.item>
        @endif
        @unless ($isGeneral)
            @if ($course->format !== 'weekly')
                <flux:menu.item icon="light-bulb" wire:click="highlightSection({{ $section->id }})">{{ $section->is_highlighted ? __('Remove highlight') : __('Highlight') }}</flux:menu.item>
            @endif
            @if ($onPage ?? true)
                <flux:menu.item icon="arrows-up-down" data-dialog wire:click="openMove('section', {{ $section->id }})">{{ __('Move') }}</flux:menu.item>
            @endif
            <flux:menu.item :icon="$section->is_visible ? 'eye-slash' : 'eye'" wire:click="toggleSection({{ $section->id }})">{{ $section->is_visible ? __('Hide') : __('Show') }}</flux:menu.item>
            <flux:menu.item icon="document-duplicate" wire:click="duplicateSection({{ $section->id }})">{{ __('Duplicate') }}</flux:menu.item>
        @endunless
        @include('livewire.content.copy-link', ['url' => $url])
        @unless ($isGeneral)
            <flux:menu.separator />
            <flux:menu.item icon="trash" variant="danger" wire:click="deleteSection({{ $section->id }})"
                wire:confirm="{{ __('Delete this section? You can restore it later.') }}">{{ __('Delete') }}</flux:menu.item>
        @endunless
    </flux:menu>
</flux:dropdown>
