<div>
    @include('livewire.activities.header', ['heading' => __('Search forum')])

    <form wire:submit="$refresh" role="search" class="mb-6 flex max-w-lg items-end gap-2">
        <flux:input wire:model="words" type="search" maxlength="100" :label="__('Words')" class="flex-1" />
        <flux:button type="submit" variant="primary">{{ __('Search') }}</flux:button>
    </form>

    @if (trim($words) !== '')
        <p role="status" class="mb-4 text-muted">{{ trans_choice('{0} No messages found|{1} :count message found|[2,*] :count messages found', $posts->count()) }}</p>
        <ul class="space-y-4">
            @foreach ($posts as $post)
                <li wire:key="found-{{ $post->id }}" class="rounded-md border border-line bg-surface p-4">
                    <a href="{{ route('forums.discussion', ['discussion' => $post->discussion, 'post' => $post->id]) }}#post-{{ $post->id }}" wire:navigate class="rounded-sm font-bold wrap-anywhere text-accent-content hover:underline">{{ $post->heading() }}</a>
                    <p class="text-sm text-muted">{{ __('by :name', ['name' => $post->user->name]) }} - <x-datetime :value="$post->created_at" /></p>
                    <p class="mt-2 wrap-anywhere">{{ $excerpts[$post->id] }}</p>
                </li>
            @endforeach
        </ul>
    @endif
</div>
