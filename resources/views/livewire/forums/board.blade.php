@use('App\Forums\ForumKind')

@php
    $blog = $forum->type === ForumKind::Blog;
    $addLabel = $announcements ? __('Add an announcement') : __('Add discussion topic');
@endphp

<section aria-labelledby="discussions-heading" x-data="{ moving: null, movingTitle: '', target: '' }">
    <h2 id="discussions-heading" class="sr-only">{{ $announcements ? __('Announcements') : __('Discussions') }}</h2>

    @if ($forum->type === ForumKind::QandA && ! $staff)
        <x-alert class="mb-4">{{ __('Post your answer to a question to see what others answered.') }}</x-alert>
    @endif

    @if (! $announcements)
        @include('livewire.groups.picker')
    @endif

    <div class="mb-4 flex flex-wrap items-center gap-3">
        @if ($create->allowed())
            <flux:button variant="primary" :href="route('forums.create', $activity)" wire:navigate>{{ $addLabel }}</flux:button>
        @endif

        <form action="{{ route('forums.search', $activity) }}" method="get" role="search" class="flex min-w-0 gap-1 sm:ms-auto">
            <flux:input name="search" type="search" maxlength="100" size="sm" :aria-label="__('Search forum')" :placeholder="__('Search forum')" class="w-44" />
            <flux:button type="submit" size="sm" icon="magnifying-glass" :aria-label="__('Search')" />
        </form>
    </div>

    <div class="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3">
        @if ($canChoose)
            <x-toggle :label="__('Subscribe to forum')" wire:model.live="subscribed" />
        @endif
        @if ($canTrack)
            <flux:button size="sm" variant="ghost" wire:click="track({{ $tracking ? 'false' : 'true' }})">{{ $tracking ? __('Do not track unread posts') : __('Track unread posts') }}</flux:button>
        @endif
        @if ($unread->isNotEmpty())
            <flux:button size="sm" variant="ghost" wire:click="markAllRead">{{ __('Mark all as read') }}</flux:button>
        @endif
    </div>

    @error('forum')<x-alert tone="danger" role="alert" class="mb-4">{{ $message }}</x-alert>@enderror

    @if ($create->denied() && $create->message())
        <p class="mb-4 text-muted">{{ $create->message() }}</p>
    @elseif ($announcements && ! $staff)
        <p class="mb-4 text-muted">{{ __('Only staff can post announcements. Everyone in the course is told about new ones.') }}</p>
    @endif

    @if ($discussions->isEmpty())
        <x-card><x-empty-state icon="chat-bubble-left-right" :title="$announcements ? __('No announcements yet') : __('No discussions yet')" /></x-card>
    @elseif ($blog)
        <ul class="space-y-4">
            @foreach ($discussions as $discussion)
                <li wire:key="discussion-{{ $discussion->id }}">
                    <article class="rounded-md border border-line bg-surface p-4" aria-labelledby="topic-{{ $discussion->id }}">
                        <div class="flex items-start gap-3">
                            <x-avatar :user="$discussion->user" />
                            <div class="min-w-0 flex-1">
                                <h3 id="topic-{{ $discussion->id }}" class="text-xl/6 font-bold wrap-anywhere text-ink">
                                    @include('livewire.forums.marks')
                                    {{ $discussion->title }}
                                </h3>
                                <p class="text-sm text-muted">{{ __('by :name', ['name' => $discussion->user->name]) }} - <x-datetime :value="$discussion->created_at" /></p>
                            </div>
                            @include('livewire.forums.discussion-menu')
                        </div>
                        @if ($discussion->openingPost)
                            <x-markdown :text="$discussion->openingPost->body" class="mt-3" />
                            <x-file-list :files="$discussion->openingPost->files" class="mt-3" />
                        @endif
                        <p class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <a href="{{ route('forums.discussion', $discussion) }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ __('Discuss this topic') }}<span class="sr-only">: {{ $discussion->title }}</span></a>
                            <span class="text-muted">{{ trans_choice('{0} No replies|{1} :count reply|[2,*] :count replies', $discussion->replies_count) }}</span>
                            @include('livewire.forums.unread', ['count' => $unread[$discussion->id] ?? 0])
                        </p>
                    </article>
                </li>
            @endforeach
        </ul>
    @else
        <x-table :aria-label="$announcements ? __('Announcements') : __('Discussions')">
            <x-slot:head>
                <th scope="col" class="w-10"><span class="sr-only">{{ __('Starred') }}</span></th>
                @foreach (['title' => [__('Discussion'), ''], 'starter' => [__('Started by'), 'min-w-40 max-md:hidden'], 'last' => [__('Last post'), 'min-w-40 max-md:hidden'], 'replies' => [__('Replies'), 'max-md:hidden']] as $column => [$label, $classes])
                    <th scope="col" class="{{ $classes }}" @if ($sort === $column) aria-sort="{{ $direction === 'asc' ? 'ascending' : 'descending' }}" @endif>
                        <button type="button" wire:click="sortBy('{{ $column }}')" class="inline-flex items-center gap-1 rounded-sm font-bold text-accent-content hover:underline">
                            {{ $label }}
                            @if ($sort === $column)
                                <flux:icon :name="$direction === 'asc' ? 'chevron-up' : 'chevron-down'" variant="micro" aria-hidden="true" />
                            @endif
                        </button>
                    </th>
                @endforeach
                <th scope="col" class="w-10"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($discussions as $discussion)
                @php $new = $unread[$discussion->id] ?? 0; @endphp
                <tr wire:key="discussion-{{ $discussion->id }}">
                    <td class="align-top">
                        <button type="button" wire:click="star({{ $discussion->id }}, {{ $discussion->is_starred ? 'false' : 'true' }})" aria-pressed="{{ $discussion->is_starred ? 'true' : 'false' }}"
                            aria-label="{{ __('Star :title', ['title' => $discussion->title]) }}"
                            class="flex size-8 items-center justify-center rounded-full hover:bg-sunk-strong {{ $discussion->is_starred ? 'text-warning' : 'text-muted' }}">
                            <flux:icon.star :variant="$discussion->is_starred ? 'mini' : 'outline'" class="size-5" aria-hidden="true" />
                        </button>
                    </td>
                    <th scope="row" class="min-w-40 text-start align-top font-normal">
                        @include('livewire.forums.marks')
                        <a href="{{ route('forums.discussion', $discussion) }}" wire:navigate class="rounded-sm wrap-anywhere text-accent-content hover:underline {{ $new ? 'font-bold' : '' }}">{{ $discussion->title }}</a>
                        @if ($discussion->group)
                            <span class="block text-sm text-muted">{{ $discussion->group->name }}</span>
                        @endif
                        <span class="mt-1 block text-sm text-muted md:hidden">
                            {{ __('Started by :name', ['name' => $discussion->user->name]) }},
                            {{ trans_choice('{0} no replies|{1} :count reply|[2,*] :count replies', $discussion->replies_count) }},
                            <x-datetime :value="$discussion->lastPost?->created_at ?? $discussion->created_at" />
                            @include('livewire.forums.unread', ['count' => $new])
                        </span>
                    </th>
                    <td class="align-top max-md:hidden">
                        <div class="flex items-center gap-2">
                            <x-avatar :user="$discussion->user" />
                            <span class="min-w-0 text-sm"><span class="block wrap-anywhere text-ink">{{ $discussion->user->name }}</span><x-datetime :value="$discussion->created_at" class="text-muted" /></span>
                        </div>
                    </td>
                    <td class="align-top max-md:hidden">
                        @if ($discussion->lastPost)
                            <div class="flex items-center gap-2">
                                <x-avatar :user="$discussion->lastPost->user" />
                                <span class="min-w-0 text-sm">
                                    <span class="block wrap-anywhere text-ink">{{ $discussion->lastPost->user->name }}</span>
                                    <a href="{{ route('forums.discussion', ['discussion' => $discussion, 'post' => $discussion->lastPost->id]) }}#post-{{ $discussion->lastPost->id }}" wire:navigate class="rounded-sm text-accent-content hover:underline"><x-datetime :value="$discussion->lastPost->created_at" /></a>
                                </span>
                            </div>
                        @endif
                    </td>
                    <td class="align-top whitespace-nowrap max-md:hidden">
                        {{ $discussion->replies_count }}
                        @include('livewire.forums.unread', ['count' => $new])
                    </td>
                    <td class="text-end align-top">@include('livewire.forums.discussion-menu')</td>
                </tr>
            @endforeach
        </x-table>
    @endif

    @if ($discussions->hasPages())
        <flux:pagination :paginator="$discussions" class="mt-4" />
    @endif

    @if ($otherForums->isNotEmpty())
        <flux:modal name="move-discussion" class="w-full max-w-md">
            <form x-on:submit.prevent="$wire.move(moving, Number(target)).then(() => $flux.modal('move-discussion').close())" class="space-y-6">
                <flux:heading level="2" size="lg">{{ __('Move this discussion') }}</flux:heading>
                <p class="wrap-anywhere text-muted" x-text="movingTitle"></p>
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
</section>
