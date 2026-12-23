{{-- One message with its buttons. The thread page puts it in a card. --}}
@use('App\Forums\Ratings')

<div class="mb-3 flex items-start gap-3">
    <x-avatar :user="$post->user" />
    <div class="min-w-0 flex-1">
        <h2 class="text-base font-bold wrap-anywhere text-ink">{{ $post->heading() }}</h2>
        <p class="text-sm text-muted">
            {{ __('by :name', ['name' => $post->user->name]) }} - <x-datetime :value="$post->created_at" />
            @if ($post->edited_at)
                <span class="block">
                    {{ $post->editor ? __('Edited by :name', ['name' => $post->editor->name]) : __('Edited') }} - <x-datetime :value="$post->edited_at" />
                </span>
            @endif
        </p>
        @if ($post->private_to_user_id)<x-badge tone="warning" class="mt-1">{{ __('Private reply to :name', ['name' => $post->privateTo->name]) }}</x-badge>@endif
    </div>
    @if ($isNew)<x-badge tone="info">{{ __('New') }}</x-badge>@endif
</div>

@if ($editing === $post->id)
    <form wire:submit="saveEdit" class="space-y-4">
        <flux:input wire:model="editSubject" :label="__('Subject')" required maxlength="{{ $post->parent_id === null ? 200 : 255 }}" autofocus />
        <x-markdown-editor :label="__('Message')" wire:model="editBody" required />
        @if ($post->files->isNotEmpty())
            <ul class="divide-y divide-line rounded-lg border border-line" aria-label="{{ __('Attached files') }}">
                @foreach ($post->files as $file)
                    <li wire:key="kept-{{ $file->id }}" class="flex items-center gap-3 px-4 py-2 text-sm">
                        <flux:icon.paper-clip variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                        <span class="min-w-0 flex-1 truncate">{{ $file->name }}</span>
                        <flux:button size="sm" variant="ghost" icon="x-mark" wire:click="removeFile({{ $file->id }})" wire:confirm="{{ __('Remove this file?') }}" :aria-label="__('Remove :name', ['name' => $file->name])" />
                    </li>
                @endforeach
            </ul>
        @endif
        @include('livewire.forums.attachments', ['kept' => $post->files->count()])
        <div class="flex gap-2">
            <flux:button type="submit" variant="primary" size="sm">{{ __('Save changes') }}</flux:button>
            <flux:button size="sm" wire:click="cancelEdit">{{ __('Cancel') }}</flux:button>
        </div>
    </form>
@else
    <x-markdown :text="$post->body" />
    <x-file-list :files="$post->files" class="mt-3" />

    @if ($forum->show_word_count && $post->word_count !== null)
        <p class="mt-3 text-sm text-muted">{{ trans_choice(':count word|:count words', $post->word_count) }}</p>
    @endif

    @if ($forum->rating_roles !== 'none')
        @php
            $mark = Ratings::aggregate($forum, $post->raters->pluck('pivot.rating'));
            $mine = $post->raters->firstWhere('id', auth()->id())?->pivot->rating;
        @endphp
        <div class="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted">
            {{-- Other people's ratings are for staff, and for the person who wrote the post unless their mark is hidden. --}}
            @if ($mark !== null && ($staff || ($ratingsShown && $post->user_id === auth()->id())))
                <span>{{ match ($forum->rating_aggregate) {
                    'count' => __('Count of ratings'),
                    'maximum' => __('Maximum rating'),
                    'minimum' => __('Minimum rating'),
                    'sum' => __('Sum of ratings'),
                    default => __('Average of ratings'),
                } }}: {{ $mark }}{{ $forum->rating_aggregate === 'count' ? '' : ' / '.$forum->rating_max }} ({{ $post->raters->count() }})</span>
            @endif
            @if (in_array('rate', $buttons[$post->id], true))
                <flux:select size="sm" class="w-28" wire:key="rate-{{ $post->id }}-{{ $mine ?? 'none' }}" x-on:change="$wire.rate({{ $post->id }}, $event.target.value)" :aria-label="__('Rate this message by :name', ['name' => $post->user->name])">
                    <flux:select.option value="">{{ __('Rate...') }}</flux:select.option>
                    @foreach (range($forum->rating_max, 0) as $points)
                        <flux:select.option :value="$points" :selected="$mine === $points">{{ $points }}</flux:select.option>
                    @endforeach
                </flux:select>
            @endif
        </div>
    @endif

    <div class="mt-4 flex flex-wrap items-center gap-x-1 gap-y-1">
        <flux:button size="sm" variant="ghost" :href="route('forums.discussion', ['discussion' => $discussion, 'post' => $post->id]).'#post-'.$post->id">{{ __('Permalink') }}</flux:button>
        @if (in_array('update', $buttons[$post->id], true))
            <flux:button size="sm" variant="ghost" wire:click="edit({{ $post->id }})">{{ __('Edit') }}</flux:button>
        @endif
        @if (in_array('delete', $buttons[$post->id], true))
            <flux:button size="sm" variant="ghost" wire:click="removePost({{ $post->id }})" wire:confirm="{{ __('Remove this message?') }}">{{ __('Delete') }}</flux:button>
        @endif
        @if ($replyingTo !== $post->id && in_array('reply', $buttons[$post->id], true))
            <flux:button size="sm" variant="ghost" wire:click="startReply({{ $post->id }})">{{ __('Reply') }}</flux:button>
        @endif
    </div>

    @if ($replyingTo === $post->id)
        <form wire:submit="postReply" class="mt-4 space-y-4 border-t border-line pt-4">
            <x-markdown-editor :label="__('Your reply')" wire:model="reply" rows="5" autofocus required />
            @error('body')<p role="alert" class="text-sm font-medium text-danger">{{ $message }}</p>@enderror
            @if ($privatePossible)
                <flux:checkbox wire:model="privately" :label="__('Reply privately')" :description="__('Only :name and staff will see it.', ['name' => $post->user->name])" />
            @endif
            <div class="flex flex-wrap items-center gap-2">
                <flux:button type="submit" variant="primary" size="sm">{{ __('Post to forum') }}</flux:button>
                <flux:button size="sm" wire:click="cancelReply">{{ __('Cancel') }}</flux:button>
                <flux:button size="sm" variant="ghost" :href="route('forums.reply', ['discussion' => $discussion, 'post' => $post->id])" wire:navigate>{{ __('Advanced') }}</flux:button>
            </div>
        </form>
    @endif
@endif
