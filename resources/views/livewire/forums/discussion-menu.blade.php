{{-- The three-dot menu of one row in the list of discussions. --}}
<flux:dropdown position="bottom" align="end">
    <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :title', ['title' => $discussion->title])" />
    <flux:menu class="max-w-[calc(100vw-2rem)]">
        <flux:menu.item icon="star" wire:click="star({{ $discussion->id }}, {{ $discussion->is_starred ? 'false' : 'true' }})">{{ $discussion->is_starred ? __('Unstar this discussion') : __('Star this discussion') }}</flux:menu.item>
        @if ($canChoose)
            @php $follows = $followed[$discussion->id] ?? false; @endphp
            <flux:menu.item icon="envelope" wire:click="follow({{ $discussion->id }}, {{ $follows ? 'false' : 'true' }})">{{ $follows ? __('Unsubscribe from this discussion') : __('Subscribe to this discussion') }}</flux:menu.item>
        @endif
        @if ($unread[$discussion->id] ?? 0)
            <flux:menu.item icon="check" wire:click="markRead({{ $discussion->id }})">{{ __('Mark as read') }}</flux:menu.item>
        @endif
        @if ($staff)
            <flux:menu.separator />
            <flux:menu.item icon="bookmark" wire:click="pin({{ $discussion->id }}, {{ $discussion->is_pinned ? 'false' : 'true' }})">{{ $discussion->is_pinned ? __('Unpin this discussion') : __('Pin this discussion') }}</flux:menu.item>
            <flux:menu.item :icon="$discussion->isLocked() ? 'lock-open' : 'lock-closed'" wire:click="lock({{ $discussion->id }}, {{ $discussion->isLocked() ? 'false' : 'true' }})">{{ $discussion->isLocked() ? __('Unlock this discussion') : __('Lock this discussion') }}</flux:menu.item>
            @if ($otherForums->isNotEmpty())
                <flux:menu.item icon="arrow-right" x-on:click="moving = {{ $discussion->id }}; movingTitle = {{ Js::from($discussion->title) }}; target = ''; $flux.modal('move-discussion').show()">{{ __('Move this discussion') }}</flux:menu.item>
            @endif
            <flux:menu.item icon="trash" variant="danger" wire:click="removeDiscussion({{ $discussion->id }})" wire:confirm="{{ __('Delete this discussion and all its replies? Students will no longer see it.') }}">{{ __('Delete discussion') }}</flux:menu.item>
        @endif
    </flux:menu>
</flux:dropdown>
