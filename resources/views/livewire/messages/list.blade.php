@use('App\Models\User')

<div class="space-y-3 p-3">
    <flux:input wire:model.live.debounce.400ms="search" type="search" maxlength="100" size="sm" icon="magnifying-glass" :placeholder="__('Search')" :aria-label="__('Search people and messages')" />

    <div role="group" aria-label="{{ __('Show') }}" class="flex gap-1">
        @foreach (['chats' => __('Chats'), 'contacts' => __('Contacts'), 'requests' => __('Requests')] as $key => $label)
            <button type="button" wire:click="showTab('{{ $key }}')" aria-pressed="{{ $tab === $key ? 'true' : 'false' }}" class="pill py-1! text-sm {{ $tab === $key ? 'is-current' : '' }}">
                {{ $label }}
                @if ($key === 'requests' && $requestCount)
                    <span class="min-w-4.5 rounded-full bg-yolk px-1 text-center text-xs leading-4.5 font-semibold text-yolk-ink">{{ $requestCount }}</span>
                @endif
            </button>
        @endforeach
    </div>
</div>

@if ($found)
    <div role="status" class="sr-only">{{ trans_choice(':count person found|:count people found', $found['people']->count()) }}, {{ trans_choice(':count message found|:count messages found', $found['messages']->count()) }}</div>
    <h3 class="px-3 py-1 font-bold">{{ __('People') }}</h3>
    @forelse ($found['people'] as $person)
        <button type="button" wire:key="found-{{ $person->id }}" wire:click="writeTo({{ $person->id }})" class="flex w-full items-center gap-3 px-3 py-2 text-start -outline-offset-2 hover:bg-sunk-strong">
            <x-avatar :user="$person" /><span class="min-w-0 truncate">{{ $person->name }}</span>
        </button>
    @empty
        <p class="px-3 pb-3 text-sm text-muted">{{ __('Nobody found') }}</p>
    @endforelse
    <h3 class="px-3 py-1 font-bold">{{ __('Messages') }}</h3>
    @forelse ($found['messages'] as $message)
        <button type="button" wire:key="hit-{{ $message->id }}" wire:click="openConversation({{ $message->conversation_id }})" class="block w-full px-3 py-2 text-start -outline-offset-2 hover:bg-sunk-strong">
            <span class="block truncate font-medium">{{ $message->sender->name }}</span>
            <span class="block truncate text-sm text-muted">{{ Str::excerpt($message->body, trim($search), ['radius' => 40]) ?? Str::limit($message->body, 80) }}</span>
        </button>
    @empty
        <p class="px-3 pb-3 text-sm text-muted">{{ __('No messages found') }}</p>
    @endforelse
@elseif ($tab === 'contacts')
    @forelse ($contacts as $person)
        <div wire:key="contact-{{ $person->id }}" class="flex items-center gap-1 pe-2 hover:bg-sunk-strong">
            <button type="button" wire:click="writeTo({{ $person->id }})" class="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-start -outline-offset-2">
                <x-avatar :user="$person" /><span class="min-w-0 truncate">{{ $person->name }}</span>
            </button>
            <flux:dropdown position="bottom" align="end">
                <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :name', ['name' => $person->name])" />
                <flux:menu>
                    <flux:menu.item wire:click="removeContact({{ $person->id }})" wire:confirm="{{ __('Remove :name from your contacts?', ['name' => $person->name]) }}">{{ __('Remove from contacts') }}</flux:menu.item>
                    <flux:menu.item variant="danger" wire:click="block({{ $person->id }})" wire:confirm="{{ __('Block :name? They will not be able to write to you.', ['name' => $person->name]) }}">{{ __('Block user') }}</flux:menu.item>
                </flux:menu>
            </flux:dropdown>
        </div>
    @empty
        <p class="px-3 text-sm text-muted">{{ __('No contacts') }}</p>
    @endforelse
@elseif ($tab === 'requests')
    @forelse ($requests as $person)
        <div wire:key="request-{{ $person->id }}" class="space-y-2 px-3 py-2">
            <p class="flex items-center gap-3"><x-avatar :user="$person" /><span class="min-w-0 truncate">{{ $person->name }}</span></p>
            <div class="flex flex-wrap gap-2">
                <flux:button size="sm" variant="primary" wire:click="acceptContact({{ $person->id }})" :aria-label="__('Accept :name', ['name' => $person->name])">{{ __('Accept') }}</flux:button>
                <flux:button size="sm" wire:click="removeContact({{ $person->id }})" :aria-label="__('Decline :name', ['name' => $person->name])">{{ __('Decline') }}</flux:button>
            </div>
        </div>
    @empty
        <p class="px-3 text-sm text-muted">{{ __('No contact requests') }}</p>
    @endforelse
@else
    @foreach (['starred' => [__('Starred'), __('No starred conversations')], 'group' => [__('Group'), ''], 'private' => [__('Private'), __('No private conversations')]] as $key => [$label, $empty])
        @continue($key === 'group' && $sections['group']->isEmpty())
        <details open wire:ignore.self wire:key="section-{{ $key }}">
            <summary class="cursor-pointer px-3 py-1.5 font-bold">{{ $label }} <span class="font-normal text-muted">({{ $sections[$key]->count() }})</span></summary>
            @forelse ($sections[$key] as $conversation)
                @php
                    $with = $conversation->other;
                    $name = $conversation->type === 'self' ? __(':name (you)', ['name' => $with->name]) : ($with?->name ?? __('Someone'));
                    $last = $conversation->last;
                    $row = 'flex w-full items-center gap-3 px-3 py-2 text-start -outline-offset-2 hover:bg-sunk-strong';
                @endphp
                <a wire:key="chat-{{ $conversation->id }}" href="{{ route('messages.conversation', $conversation->id) }}"
                    @if ($drawer) wire:click.prevent="openConversation({{ $conversation->id }})" @else wire:navigate @endif
                    @if ($conversationId === $conversation->id) aria-current="true" @endif
                    class="{{ $row }} {{ $conversationId === $conversation->id ? 'bg-accent-soft' : '' }}">
                    @if ($with instanceof User)
                        <x-avatar :user="$with" />
                    @else
                        <span class="flex size-9 shrink-0 items-center justify-center rounded-full bg-neutral-soft text-neutral-ink"><flux:icon.user-group variant="mini" aria-hidden="true" /></span>
                    @endif
                    <span class="min-w-0 flex-1">
                        <span class="flex items-center gap-1">
                            <span class="truncate {{ $conversation->unread ? 'font-bold' : 'font-medium' }}">{{ $name }}</span>
                            @if ($conversation->is_muted)<flux:icon.bell-slash variant="micro" class="shrink-0 text-muted" aria-hidden="true" /><span class="sr-only">{{ __('Muted') }}</span>@endif
                        </span>
                        @if ($last)
                            <span class="block truncate text-sm text-muted">{{ $last->sender_id === auth()->id() && $conversation->type !== 'self' ? __('You:').' ' : ($conversation->type === 'group' ? $last->sender->name.': ' : '') }}{{ Str::limit($last->body, 80) }}</span>
                        @endif
                    </span>
                    <span class="flex shrink-0 flex-col items-end gap-1 text-xs text-muted">
                        @if ($last)<span>{{ $last->created_at->diffForHumans(short: true) }}</span>@endif
                        @if ($conversation->unread)
                            <span class="min-w-5 rounded-full bg-yolk px-1.5 text-center leading-5 font-semibold text-yolk-ink">{{ $conversation->unread }}<span class="sr-only"> {{ __('unread') }}</span></span>
                        @endif
                    </span>
                </a>
            @empty
                <p class="px-3 pb-2 text-sm text-muted">{{ $empty }}</p>
            @endforelse
        </details>
    @endforeach
@endif
