<details class="space-y-3" @if ($comments->isNotEmpty() && $comments->count() < 10) open @endif wire:ignore.self>
    <summary class="cursor-pointer text-accent-content">{{ __('Comments (:count)', ['count' => $comments->count()]) }}</summary>

    <ul class="mt-3 space-y-3">
        @foreach ($comments as $entry)
            <li wire:key="comment-{{ $entry->id }}">
                <p class="text-sm text-muted"><strong class="text-ink">{{ $this->writer($entry) }}</strong> <x-datetime :value="$entry->created_at" /></p>
                <p class="whitespace-pre-line wrap-anywhere">{{ $entry->body }}</p>
            </li>
        @endforeach
    </ul>

    @if ($canAdd)
        <form wire:submit="add" class="mt-3 space-y-2">
            <flux:textarea wire:model="comment" :label="__('Add a comment')" rows="2" maxlength="5000" data-stacked />
            <flux:button type="submit" size="sm">{{ __('Save comment') }}</flux:button>
        </form>
    @endif
</details>
