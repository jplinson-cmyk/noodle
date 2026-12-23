@use('App\Forums\ForumKind')
@use('App\Forums\Ratings')

<div x-data x-on:post-added.window="$nextTick(() => document.getElementById('post-' + $event.detail.id)?.focus())">
    @unless ($embedded)
        @include('livewire.activities.header', ['heading' => $discussion->title])
    @endunless

    <div class="mb-4 flex flex-wrap items-center gap-3">
        <flux:select wire:model.live="mode" size="sm" class="w-full sm:w-auto" :aria-label="__('Display mode')">
            <flux:select.option value="flat-oldest">{{ __('Display replies flat, with oldest first') }}</flux:select.option>
            <flux:select.option value="flat-newest">{{ __('Display replies flat, with newest first') }}</flux:select.option>
            <flux:select.option value="threaded">{{ __('Display replies in threaded form') }}</flux:select.option>
            <flux:select.option value="nested">{{ __('Display replies in nested form') }}</flux:select.option>
        </flux:select>

        @if (! $embedded && $discussion->is_pinned)<x-badge tone="info">{{ __('Pinned') }}</x-badge>@endif
        @if (! $embedded && ! $discussion->isShownNow())<x-badge tone="warning">{{ __('Hidden from students now') }}</x-badge>@endif

        <div class="ms-auto flex flex-wrap items-center gap-3">
            @if ($canChoose)
                <x-toggle :label="__('Subscribe')" wire:model.live="subscribed" />
            @endif
            <flux:dropdown position="bottom" align="end">
                <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Discussion actions')" />
                <flux:menu class="max-w-[calc(100vw-2rem)]">
                    <flux:menu.item icon="star" wire:click="star({{ $starred ? 'false' : 'true' }})">{{ $starred ? __('Unstar this discussion') : __('Star this discussion') }}</flux:menu.item>
                    @if ($staff)
                        @unless ($single)
                            <flux:menu.item icon="bookmark" wire:click="pin({{ $discussion->is_pinned ? 'false' : 'true' }})">{{ $discussion->is_pinned ? __('Unpin this discussion') : __('Pin this discussion') }}</flux:menu.item>
                        @endunless
                        <flux:menu.item :icon="$locked ? 'lock-open' : 'lock-closed'" wire:click="lock({{ $locked ? 'false' : 'true' }})">{{ $locked ? __('Unlock this discussion') : __('Lock this discussion') }}</flux:menu.item>
                        @if ($otherForums->isNotEmpty())
                            <flux:menu.item icon="arrow-right" x-on:click="$flux.modal('move-discussion').show()">{{ __('Move this discussion') }}</flux:menu.item>
                        @endif
                        @unless ($single)
                            <flux:menu.separator />
                            <flux:menu.item icon="trash" variant="danger" wire:click="removeDiscussion" wire:confirm="{{ __('Delete this discussion and all its replies? Students will no longer see it.') }}">{{ __('Delete discussion') }}</flux:menu.item>
                        @endunless
                    @endif
                </flux:menu>
            </flux:dropdown>
        </div>
    </div>

    @error('forum')<x-alert tone="danger" role="alert" class="mb-4">{{ $message }}</x-alert>@enderror

    @if ($locked)
        <x-alert tone="warning" class="mb-4">{{ $staff ? __('This discussion is locked. Students can read it but not reply.') : __('This discussion is locked. You can read it but not reply.') }}</x-alert>
    @endif

    @if ($hidesReplies)
        <x-alert class="mb-4">{{ $posts->total() > 0
            ? __('Thank you for your answer. You will see what others wrote once the time to change yours is over.')
            : __('Post your answer to see what others answered.') }}</x-alert>
    @endif

    <div class="space-y-4">
        @foreach ($posts as $post)
            @php
                $depth = $post->depth;
                $isNew = in_array($post->id, $unread, true);
                $folded = $mode === 'threaded' && $depth > 0;
            @endphp
            {{-- Two steps of indent on a phone, four on a wide screen. --}}
            <div wire:key="post-{{ $post->id }}" @class([
                'ms-4 sm:ms-6' => $depth === 1 && ! str_starts_with($mode, 'flat'),
                'ms-8 sm:ms-12' => $depth === 2,
                'ms-8 sm:ms-18' => $depth === 3,
                'ms-8 sm:ms-24' => $depth >= 4,
            ])>
                @if ($post->trashed())
                    <article id="post-{{ $post->id }}" tabindex="-1" class="rounded-md border border-dashed border-line px-4 py-3 text-sm text-muted">{{ __('This message was removed.') }}</article>
                @elseif ($folded && $editing !== $post->id && $replyingTo !== $post->id)
                    <article id="post-{{ $post->id }}" tabindex="-1" aria-label="{{ __('Message by :name', ['name' => $post->user->name]) }}">
                        <details class="rounded-md border border-line bg-surface" wire:ignore.self x-data x-init="if (location.hash === '#post-{{ $post->id }}') $el.open = true">
                            <summary class="cursor-pointer px-4 py-2 wrap-anywhere">
                                @if ($isNew)<x-badge tone="info">{{ __('New') }}</x-badge>@endif
                                <span class="text-accent-content">{{ $post->heading() }}</span>
                                <span class="text-sm text-muted">{{ __('by :name', ['name' => $post->user->name]) }} - <x-datetime :value="$post->created_at" /></span>
                            </summary>
                            <div class="border-t border-line p-4">@include('livewire.forums.post')</div>
                        </details>
                    </article>
                @else
                    <article id="post-{{ $post->id }}" tabindex="-1" aria-label="{{ __('Message by :name', ['name' => $post->user->name]) }}"
                        @class(['rounded-md border border-line bg-surface p-4', 'border-s-4 border-s-accent' => $isNew])>
                        @include('livewire.forums.post')
                    </article>
                @endif
            </div>
        @endforeach
    </div>

    @if ($posts->hasPages())
        <flux:pagination :paginator="$posts" class="mt-4" />
    @endif

    @if (! $canReply && ! $locked)
        <p class="mt-4 text-muted">{{ __('You can read this discussion but not reply.') }}</p>
    @endif

    @unless ($embedded)
        <nav aria-label="{{ __('Discussions') }}" class="mt-6 flex items-center justify-between gap-3 border-t border-line pt-4">
            @if ($newer)
                <flux:button variant="ghost" icon="chevron-left" :href="route('forums.discussion', $newer)" wire:navigate :aria-label="__('Newer discussion: :title', ['title' => $newer->title])" :title="$newer->title" />
            @else
                <span class="size-10"></span>
            @endif
            <a href="{{ route('activities.show', $activity) }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ __('Go to all discussions') }}</a>
            @if ($older)
                <flux:button variant="ghost" icon="chevron-right" :href="route('forums.discussion', $older)" wire:navigate :aria-label="__('Older discussion: :title', ['title' => $older->title])" :title="$older->title" />
            @else
                <span class="size-10"></span>
            @endif
        </nav>
    @endunless

    @if ($otherForums->isNotEmpty())
        <flux:modal name="move-discussion" class="w-full max-w-md">
            <form x-data="{ target: '' }" x-on:submit.prevent="$wire.move(Number(target)).then(() => $flux.modal('move-discussion').close())" class="space-y-6">
                <flux:heading level="2" size="lg">{{ __('Move this discussion') }}</flux:heading>
                <flux:select x-model="target" required :label="__('Move to')">
                    <flux:select.option value="">{{ __('Choose a forum') }}</flux:select.option>
                    @foreach ($otherForums as $other)
                        <flux:select.option :value="$other->id">{{ $other->title }}</flux:select.option>
                    @endforeach
                </flux:select>
                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Move') }}</flux:button>
                </div>
            </form>
        </flux:modal>
    @endif
</div>
