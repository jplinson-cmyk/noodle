<div>
    @include('livewire.activities.header', ['heading' => $discussion->title])

    @include('livewire.forums.allowance')

    <article class="mb-6 rounded-md border border-line bg-surface p-4" aria-label="{{ __('The message you answer') }}">
        <div class="mb-3 flex items-center gap-3">
            <x-avatar :user="$answered->user" />
            <div class="min-w-0">
                <p class="font-bold wrap-anywhere text-ink">{{ $answered->heading() }}</p>
                <p class="text-sm text-muted">{{ __('by :name', ['name' => $answered->user->name]) }} - <x-datetime :value="$answered->created_at" /></p>
            </div>
        </div>
        <x-markdown :text="$answered->body" />
    </article>

    <form wire:submit="save">
        <x-form-section :title="__('Your reply')" open>
            <div class="space-y-6">
                <flux:input wire:model="subject" :label="__('Subject')" required maxlength="255" />
                <x-markdown-editor :label="__('Message')" wire:model="body" required />
                @include('livewire.forums.attachments')
                @if ($canChoose)
                    <flux:checkbox wire:model="subscribe" :label="__('Send me notifications of new posts in this discussion')" />
                @endif
                @if ($privatePossible)
                    <flux:checkbox wire:model="privately" :label="__('Reply privately')" :description="__('Only :name and staff will see it.', ['name' => $answered->user->name])" />
                @endif
                @if ($staff)
                    <flux:checkbox wire:model="mailNow" :label="__('Send forum post notifications with no editing-time delay')" />
                @endif
            </div>
        </x-form-section>

        <div class="mt-6 flex flex-wrap gap-2">
            <flux:button type="submit" variant="primary">{{ __('Post to forum') }}</flux:button>
            <flux:button :href="route('forums.discussion', $discussion)" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
