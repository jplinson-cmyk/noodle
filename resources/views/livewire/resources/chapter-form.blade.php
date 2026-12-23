<div class="space-y-6">
    @include('livewire.resources.activity-header', ['here' => $chapterId ? __('Edit chapter') : __('Add chapter')])

    <form wire:submit="save" class="space-y-6">
        <x-card class="space-y-6">
            <flux:heading level="2" size="lg">{{ $chapterId ? __('Edit chapter') : __('Add chapter') }}</flux:heading>
            <flux:input wire:model="title" :label="__('Chapter title')" maxlength="255" required />
            @if ($mustBeMain)
                <flux:text>{{ __('The first chapter of a book cannot be a subchapter.') }}</flux:text>
            @else
                <flux:checkbox wire:model="is_subchapter" :label="__('Subchapter')" />
            @endif
            <x-markdown-editor wire:model="body" :label="__('Content')" rows="16" />
            @include('livewire.resources.image-fields', ['prefix' => ''])
        </x-card>

        <div class="flex gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            <flux:button :href="route('activities.show', $chapterId ? [$activity, 'chapter' => $chapterId] : $activity)" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
