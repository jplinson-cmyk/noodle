<div>
    <x-page-header :title="__('Notifications')">
        <x-slot:actions>
            @if ($hasUnread)
                <flux:button wire:click="markAllRead" icon="check">{{ __('Mark all as read') }}</flux:button>
            @endif
            <flux:button icon="cog-6-tooth" :href="route('preferences.notifications')" wire:navigate :aria-label="__('Notification preferences')" :title="__('Notification preferences')" />
        </x-slot:actions>
    </x-page-header>

    <flux:select wire:model.live="filter" size="sm" class="mb-4 w-40" :aria-label="__('Show')">
        <flux:select.option value="all">{{ __('All') }}</flux:select.option>
        <flux:select.option value="unread">{{ __('Unread') }}</flux:select.option>
    </flux:select>

    @if ($notifications->isEmpty())
        <x-empty-state icon="bell" :title="$filter === 'unread' ? __('Nothing unread') : __('No notifications yet')">
            {{ __('You will hear about marks, announcements and deadlines here.') }}
        </x-empty-state>
    @else
        <ul class="divide-y divide-line overflow-hidden rounded-md border border-line bg-surface">
            @foreach ($notifications as $notification)
                @php $title = $notification->data['title'] ?? $notification->data['message'] ?? __('notification'); @endphp
                <li wire:key="{{ $notification->id }}" class="flex items-start gap-1 pe-2 {{ $notification->unread() ? 'bg-accent-soft' : '' }}">
                    <button type="button" wire:click="open('{{ $notification->id }}')" class="flex min-w-0 flex-1 cursor-pointer items-start gap-4 px-4 py-3 text-start -outline-offset-2 hover:bg-sunk-strong">
                        @include('livewire.notifications.notice', ['short' => false])
                    </button>
                    @if ($notification->unread())
                        <flux:button size="sm" variant="ghost" icon="check" class="mt-2" wire:click="markRead('{{ $notification->id }}')" :aria-label="__('Mark as read: :title', ['title' => $title])" :title="__('Mark as read')" />
                    @endif
                    <flux:button size="sm" variant="ghost" icon="x-mark" class="mt-2" wire:click="removeNotification('{{ $notification->id }}')" :aria-label="__('Remove: :title', ['title' => $title])" :title="__('Remove')" />
                </li>
            @endforeach
        </ul>

        @if ($notifications->hasPages())
            <flux:pagination :paginator="$notifications" class="mt-4" />
        @endif
    @endif
</div>
