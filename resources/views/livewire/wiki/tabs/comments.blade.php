<div class="max-w-3xl space-y-4">
    @forelse ($comments as $item)
        <article wire:key="comment-{{ $item->id }}" aria-label="{{ __('Comment by :name', ['name' => $item->user->name]) }}">
            <x-card>
                <div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <x-avatar :user="$item->user" />
                    <span class="font-semibold text-ink">{{ $item->user->name }}</span>
                    <x-datetime :value="$item->created_at" class="text-muted" />
                    @if ($canModerate || ($canWrite && $item->user_id === auth()->id()))
                        <flux:button size="sm" variant="ghost" class="ms-auto" wire:click="removeComment({{ $item->id }})" wire:confirm="{{ __('Remove this comment?') }}" :aria-label="__('Remove the comment by :name', ['name' => $item->user->name])">{{ __('Remove') }}</flux:button>
                    @endif
                </div>
                <x-markdown :text="$item->body" />
            </x-card>
        </article>
    @empty
        <x-empty-state icon="chat-bubble-left" :title="__('No comments on this page')" />
    @endforelse

    @if ($comments->hasPages())
        <flux:pagination :paginator="$comments" />
    @endif

    @if ($canWrite)
        <form wire:submit="addComment" class="space-y-4">
            <x-markdown-editor :label="__('Your comment')" wire:model="comment" rows="4" />
            <flux:button type="submit" variant="primary">{{ __('Add comment') }}</flux:button>
        </form>
    @endif
</div>
