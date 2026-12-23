<x-form-section :title="__('Content')" open>
    <x-file-input :course="$course" wire:model="settings.files" multiple :label="__('Add files')" />
    @if ($activity)
        <p>
            {{ trans_choice('{0} This folder is empty.|{1} One file is in this folder.|[2,*] :count files are in this folder.', $activity->files()->where('collection', 'folder')->count()) }}
            <a href="{{ route('folders.files', $activity) }}" wire:navigate class="text-accent-content underline-offset-4 hover:underline">{{ __('Manage files and sub-folders') }}</a>
        </p>
    @else
        <flux:text>{{ __('After saving you can make sub-folders, and move or rename files.') }}</flux:text>
    @endif
</x-form-section>

<x-form-section :title="__('Appearance')">
    <flux:select wire:model="settings.inline" :label="__('Display folder contents')">
        <flux:select.option value="0">{{ __('On a separate page') }}</flux:select.option>
        <flux:select.option value="1">{{ __('Inline on the course page') }}</flux:select.option>
    </flux:select>
    <flux:checkbox wire:model="settings.show_expanded" :label="__('Show sub-folders expanded')" />
    <flux:checkbox wire:model="settings.show_download" :label="__('Show download folder button')" />
</x-form-section>
