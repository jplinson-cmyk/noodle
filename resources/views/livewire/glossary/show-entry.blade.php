<div>
    @include('livewire.activities.header', ['heading' => null])

    <x-card>
        @unless ($entry->is_approved)
            <x-badge tone="warning" class="mb-2">{{ __('Waiting for approval') }}</x-badge>
        @endunless
        @include('livewire.glossary.entry', ['format' => $glossary->display_format === 'faq' ? 'faq' : 'full', 'linked' => false])
        <div class="mt-4 flex flex-wrap gap-2">
            @if ($staff)
                <flux:button wire:click="approve({{ $entry->is_approved ? 'false' : 'true' }})">{{ $entry->is_approved ? __('Undo approval') : __('Approve') }}</flux:button>
            @endif
            @can('update', $entry)
                <flux:button :href="route('glossary.edit', [$activity, $entry->id])" wire:navigate>{{ __('Edit') }}</flux:button>
                <flux:button variant="danger" wire:click="delete" wire:confirm="{{ __('Delete this entry?') }}">{{ __('Delete') }}</flux:button>
            @endcan
            <flux:button variant="ghost" :href="route('activities.show', $activity)" wire:navigate>{{ __('Back to the glossary') }}</flux:button>
        </div>
    </x-card>

    @if ($comments)
        <section class="mt-8" aria-labelledby="comments">
            <h2 id="comments" class="mb-4 text-2xl/7 font-bold">{{ __('Comments (:n)', ['n' => $comments->total()]) }}</h2>
            <ul class="space-y-3">
                @foreach ($comments as $comment)
                    <li wire:key="comment-{{ $comment->id }}" class="flex gap-3">
                        <x-avatar :user="$comment->user" />
                        <div class="min-w-0 flex-1">
                            <p class="text-sm"><span class="font-medium">{{ $comment->user->name }}</span> <span class="text-muted"><x-datetime :value="$comment->created_at" /></span></p>
                            <p class="whitespace-pre-line wrap-anywhere">{{ $comment->body }}</p>
                        </div>
                        @if ($staff || $comment->user_id === auth()->id())
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="deleteComment({{ $comment->id }})" wire:confirm="{{ __('Delete this comment?') }}" :aria-label="__('Delete the comment by :name', ['name' => $comment->user->name])" />
                        @endif
                    </li>
                @endforeach
            </ul>
            <flux:pagination :paginator="$comments" class="mt-4" />
            @can('comment', $entry)
                <form wire:submit="comment" class="mt-6 space-y-3">
                    <flux:textarea wire:model="body" rows="3" maxlength="5000" :label="__('Add a comment')" />
                    <flux:button type="submit" variant="primary">{{ __('Save comment') }}</flux:button>
                </form>
            @endcan
        </section>
    @endif
</div>
