<div class="space-y-6">
    @include('livewire.resources.activity-header', ['here' => __('Single view')])
    @include('livewire.records.toolbar', ['single' => true])

    @if (! $record)
        <x-card>
            <x-empty-state icon="circle-stack" :title="__('No entries yet')" />
        </x-card>
    @else
        <nav aria-label="{{ __('Entries') }}" class="flex justify-between gap-3">
            <div>
                @if ($older)
                    <flux:button icon="chevron-left" :href="route('records.entry', [$activity, $older])" wire:navigate>{{ __('Older entry') }}</flux:button>
                @endif
            </div>
            <div>
                @if ($newer)
                    <flux:button icon:trailing="chevron-right" :href="route('records.entry', [$activity, $newer])" wire:navigate>{{ __('Newer entry') }}</flux:button>
                @endif
            </div>
        </nav>

        @include('livewire.records.entry', ['single' => true])

        @if ($set->allows_comments)
            <section id="comments" aria-labelledby="comments-heading" class="space-y-4">
                <h2 id="comments-heading" class="text-2xl/7 font-bold">{{ __('Comments (:count)', ['count' => $record->comments->count()]) }}</h2>

                @foreach ($record->comments as $comment)
                    <x-card wire:key="comment-{{ $comment->id }}">
                        <div class="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <x-avatar :user="$comment->user" :size="30" />
                            <span class="font-semibold text-ink">{{ $comment->user->name }}</span>
                            <x-datetime :value="$comment->created_at" class="text-sm text-muted" />
                            @if ($staff || ($canComment && $comment->user_id === auth()->id()))
                                <flux:button size="sm" variant="ghost" class="ms-auto" wire:click="removeComment({{ $comment->id }})" wire:confirm="{{ __('Delete this comment?') }}">{{ __('Delete') }}</flux:button>
                            @endif
                        </div>
                        <x-markdown :text="$comment->body" />
                    </x-card>
                @endforeach

                @if ($canComment)
                    <form wire:submit="postComment" class="space-y-3">
                        <flux:textarea wire:model="comment" :label="__('Add a comment')" rows="3" maxlength="5000" />
                        <flux:button type="submit" variant="primary">{{ __('Save comment') }}</flux:button>
                    </form>
                @endif
            </section>
        @endif
    @endif
</div>
