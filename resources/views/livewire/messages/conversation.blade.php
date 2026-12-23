@use('App\Livewire\Messages\Messenger')
@use('App\Models\User')
@use('App\Support\LocalTime')

@php
    $person = $open->type === 'private' && $other instanceof User ? $other : null;
    $profile = $person && auth()->user()->can('viewProfile', $person) ? route('user.show', $person) : null;
    $name = $open->type === 'self' ? __(':name (you)', ['name' => $other->name]) : ($other?->name ?? __('Someone'));
@endphp

<header class="flex shrink-0 items-center gap-2 border-b border-line p-2">
    @if ($drawer)
        <flux:button size="sm" variant="ghost" icon="arrow-left" wire:click="closeConversation" :aria-label="__('Back to all conversations')" />
    @else
        <flux:button size="sm" variant="ghost" icon="arrow-left" class="md:hidden" :href="route('messages.index')" wire:navigate :aria-label="__('Back to all conversations')" />
    @endif
    @if ($other instanceof User)
        <x-avatar :user="$other" />
    @endif
    <h3 class="min-w-0 flex-1 truncate font-bold">
        @if ($profile)
            <a href="{{ $profile }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ $name }}</a>
        @else
            {{ $name }}
        @endif
        @if ($open->type === 'group')
            <span class="block text-sm font-normal text-muted">{{ trans_choice(':count person|:count people', $open->group->members()->count()) }}</span>
        @endif
    </h3>
    <flux:dropdown position="bottom" align="end">
        <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Conversation actions')" />
        <flux:menu>
            @if ($person)
                @if ($profile)<flux:menu.item :href="$profile" wire:navigate>{{ __('View profile') }}</flux:menu.item>@endif
                @if ($relation === 'contact')
                    <flux:menu.item wire:click="removeContact({{ $person->id }})" wire:confirm="{{ __('Remove :name from your contacts?', ['name' => $person->name]) }}">{{ __('Remove from contacts') }}</flux:menu.item>
                @elseif ($relation !== 'sent' && ! $blocked)
                    <flux:menu.item wire:click="addContact({{ $person->id }})">{{ __('Add to contacts') }}</flux:menu.item>
                @endif
                @if ($blocked)
                    <flux:menu.item wire:click="unblock({{ $person->id }})">{{ __('Unblock user') }}</flux:menu.item>
                @else
                    <flux:menu.item wire:click="block({{ $person->id }})" wire:confirm="{{ __('Block :name? They will not be able to write to you.', ['name' => $person->name]) }}">{{ __('Block user') }}</flux:menu.item>
                @endif
            @endif
            @if ($open->type !== 'self')
                <flux:menu.item wire:click="mute({{ $open->is_muted ? 'false' : 'true' }})">{{ $open->is_muted ? __('Unmute conversation') : __('Mute conversation') }}</flux:menu.item>
                <flux:menu.item wire:click="star({{ $open->is_starred ? 'false' : 'true' }})">{{ $open->is_starred ? __('Unstar conversation') : __('Star conversation') }}</flux:menu.item>
            @endif
            @if ($days->isNotEmpty())
                <flux:menu.separator />
                <flux:menu.item wire:click="pickMessages(true)">{{ __('Select messages') }}</flux:menu.item>
                <flux:menu.item variant="danger" wire:click="deleteConversation" wire:confirm="{{ __('Delete this conversation for you? Other people keep their copy.') }}">{{ __('Delete conversation') }}</flux:menu.item>
            @endif
        </flux:menu>
    </flux:dropdown>
</header>

<div data-messages tabindex="0" role="log" aria-label="{{ __('Messages') }}" class="min-h-0 flex-1 space-y-3 overflow-y-auto bg-sunk p-3 -outline-offset-2">
    @if ($hasOlder)
        <div class="text-center"><flux:button size="sm" wire:click="showOlder">{{ __('Show older messages') }}</flux:button></div>
    @endif

    @forelse ($days as $day => $messages)
        <div wire:key="day-{{ $day }}" class="space-y-2">
            <h4 class="text-center text-sm text-muted">{{ Messenger::dayLabel($day) }}</h4>
            @foreach ($messages as $message)
                @php $mine = $message->sender_id === auth()->id(); @endphp
                <div wire:key="message-{{ $message->id }}" class="flex items-end gap-2 {{ $mine ? 'justify-end' : '' }}">
                    @if ($picking)
                        <input type="checkbox" wire:model="picked" value="{{ $message->id }}" class="mb-2 size-5 shrink-0" aria-label="{{ __('Select the message: :text', ['text' => Str::limit($message->body, 60)]) }}">
                    @endif
                    <div class="max-w-[85%] rounded-2xl px-3 py-2 {{ $mine ? 'rounded-ee-sm bg-accent text-accent-foreground' : 'rounded-es-sm border border-line bg-surface text-ink' }}">
                        @if ($open->type === 'group' && ! $mine)
                            <p class="text-sm font-bold">{{ $message->sender->name }}</p>
                        @else
                            <span class="sr-only">{{ $mine ? __('You') : $message->sender->name }}:</span>
                        @endif
                        <p class="wrap-anywhere whitespace-pre-wrap">{{ $message->body }}</p>
                        <p class="text-end text-xs">{{ substr(LocalTime::forInput($message->created_at, auth()->user()), 11) }}</p>
                    </div>
                </div>
            @endforeach
        </div>
    @empty
        <p class="py-8 text-center text-muted">{{ $open->type === 'self' ? __('A place for your own notes, drafts and links. Only you can see it.') : __('No messages yet') }}</p>
    @endforelse
</div>

<footer class="shrink-0 border-t border-line p-3">
    @if ($picking)
        <div class="flex flex-wrap gap-2">
            <flux:button size="sm" variant="danger" wire:click="deletePicked" wire:confirm="{{ __('Delete the selected messages for you? Other people keep their copy.') }}">{{ __('Delete selected messages') }}</flux:button>
            <flux:button size="sm" wire:click="pickMessages(false)">{{ __('Cancel') }}</flux:button>
        </div>
    @elseif ($canSend)
        <form wire:submit="send" class="flex items-end gap-2">
            <div class="min-w-0 flex-1">
                <textarea wire:model="body" rows="2" maxlength="{{ App\Messages\Conversations::MAX_LENGTH }}" placeholder="{{ __('Write a message...') }}" aria-label="{{ __('Write a message') }}"
                    @error('body') aria-invalid="true" aria-describedby="message-error" @enderror
                    @if ($enterSends) x-on:keydown.enter="if (! $event.shiftKey && ! $event.isComposing) { $event.preventDefault(); $wire.send() }" @endif
                    class="block max-h-40 w-full resize-y rounded-lg border border-line-strong bg-surface px-3 py-2 text-ink"></textarea>
                @error('body')<p id="message-error" role="alert" class="mt-1 text-sm font-medium text-danger">{{ $message }}</p>@enderror
            </div>
            <flux:button type="submit" variant="primary" icon="paper-airplane" :aria-label="__('Send message')" :title="__('Send message')" />
        </form>
    @elseif ($blocked)
        <p class="mb-2">{{ __('You have blocked this user.') }}</p>
        <flux:button size="sm" wire:click="unblock({{ $person->id }})">{{ __('Unblock user') }}</flux:button>
    @elseif ($person)
        <p class="mb-2">{{ __('You cannot write to :name now.', ['name' => $person->name]) }}</p>
        @if ($relation === 'none' && $needsContact)
            <flux:button size="sm" wire:click="addContact({{ $person->id }})">{{ __('Add to contacts') }}</flux:button>
        @elseif ($relation === 'sent')
            <p class="text-sm text-muted">{{ __('Contact request sent') }}</p>
        @elseif ($relation === 'received')
            <flux:button size="sm" wire:click="acceptContact({{ $person->id }})">{{ __('Accept and add to contacts') }}</flux:button>
        @endif
    @else
        <p class="text-muted">{{ __('You cannot write here.') }}</p>
    @endif
</footer>
