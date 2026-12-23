<div class="shrink-0" wire:poll.visible.60s>
    <flux:dropdown position="bottom" align="end">
        <button type="button" class="topbar-icon" wire:click="show" aria-label="{{ trans_choice('{0} Notifications|[1,*] Notifications, :count unread', $unread) }}">
            <flux:icon.bell aria-hidden="true" />
            @if ($unread)
                <span aria-hidden="true" class="absolute end-0 top-0 min-w-4.5 rounded-full bg-yolk px-1 text-center text-[0.6875rem] leading-4.5 font-semibold text-yolk-ink tabular-nums">{{ $unread > 99 ? '99+' : $unread }}</span>
            @endif
        </button>

        <div popover="manual" role="dialog" aria-label="{{ __('Notifications') }}" class="w-[min(24rem,calc(100vw-1rem))] rounded-lg border border-line bg-surface p-0 text-ink shadow-xs">
            <div class="flex items-center gap-1 border-b border-line px-3 py-2">
                <h2 class="flex-1 font-bold">{{ __('Notifications') }}</h2>
                @if ($unread)
                    <flux:button size="sm" variant="ghost" icon="check" wire:click="markAllRead" :aria-label="__('Mark all as read')" :title="__('Mark all as read')" />
                @endif
                <flux:button size="sm" variant="ghost" icon="cog-6-tooth" :href="route('preferences.notifications')" wire:navigate :aria-label="__('Notification preferences')" :title="__('Notification preferences')" />
            </div>

            <div class="max-h-[min(28rem,60dvh)] overflow-y-auto">
                @if ($notifications === null)
                    <p class="px-4 py-8 text-center text-muted" role="status">{{ __('Loading') }}</p>
                @elseif ($notifications->isEmpty())
                    <p class="px-4 py-8 text-center text-muted">{{ __('You have no notifications') }}</p>
                @else
                    <ul class="divide-y divide-line">
                        @foreach ($notifications as $notification)
                            <li wire:key="bell-{{ $notification->id }}">
                                <button type="button" wire:click="open('{{ $notification->id }}')" class="flex w-full cursor-pointer items-start gap-3 px-3 py-2.5 text-start -outline-offset-2 hover:bg-sunk-strong {{ $notification->unread() ? 'bg-accent-soft' : '' }}">
                                    @include('livewire.notifications.notice', ['short' => true])
                                </button>
                            </li>
                        @endforeach
                    </ul>
                @endif
            </div>

            <a href="{{ route('notifications.index') }}" wire:navigate class="block rounded-b-lg border-t border-line px-3 py-2.5 text-center text-accent-content -outline-offset-2 hover:underline">{{ __('See all') }}</a>
        </div>
    </flux:dropdown>
</div>
