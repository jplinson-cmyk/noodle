<x-form-section :title="__('Media')" open>
    <flux:text>{{ __('Shown on the course page, under the text above.') }}</flux:text>

    @include('livewire.resources.image-fields', ['prefix' => 'settings.'])

    @if ($activity && $activity->files()->where('collection', 'media')->exists())
        <x-file-list :files="$activity->files()->where('collection', 'media')->get()" />
        <flux:checkbox wire:model="settings.remove_media" :label="__('Remove this recording')" />
    @endif
    <x-file-input :course="$course" wire:model="settings.media" :label="__('Sound or video (optional)')" accept=".mp3,.m4a,.wav,.ogg,.mp4,.webm,.mov" />
</x-form-section>
