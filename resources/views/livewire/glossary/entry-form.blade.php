<div>
    @include('livewire.activities.header', ['heading' => $entryId ? __('Edit entry') : __('Add entry')])

    <form wire:submit="save" class="space-y-6">
        <flux:input wire:model="concept" :label="__('Concept')" maxlength="200" required autofocus />
        <x-markdown-editor wire:model="definition" :label="__('Definition')" rows="8" />
        <flux:textarea wire:model="aliases" rows="3" :label="__('Keywords')" :description="__('Other words for the same thing. Put each one on its own line.')" />

        @if ($choices->isNotEmpty())
            <flux:checkbox.group wire:model="categories" :label="__('Categories')">
                @foreach ($choices as $choice)
                    <flux:checkbox value="{{ $choice->id }}" :label="$choice->name" />
                @endforeach
            </flux:checkbox.group>
        @endif

        @if ($files->isNotEmpty())
            <fieldset>
                <legend class="mb-2 text-sm font-medium">{{ __('Attached files') }}</legend>
                <ul class="space-y-2">
                    @foreach ($files as $file)
                        <li wire:key="file-{{ $file->id }}" class="flex items-center gap-2">
                            <span class="min-w-0 truncate">{{ $file->name }}</span>
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="removeFile({{ $file->id }})" wire:confirm="{{ __('Delete this file?') }}" :aria-label="__('Delete :name', ['name' => $file->name])" />
                        </li>
                    @endforeach
                </ul>
            </fieldset>
        @endif
        <x-file-input :course="$activity->course" wire:model="uploads" multiple :label="__('Attachments')" />
        @if ($uploads)
            <ul class="space-y-2">
                @foreach ($uploads as $i => $upload)
                    <li wire:key="upload-{{ $i }}" class="flex items-center gap-2">
                        <span class="min-w-0 truncate">{{ $upload->getClientOriginalName() }}</span>
                        <flux:button size="sm" variant="ghost" icon="x-mark" wire:click="dropUpload({{ $i }})" :aria-label="__('Remove :name', ['name' => $upload->getClientOriginalName()])" />
                    </li>
                @endforeach
            </ul>
        @endif

        <fieldset class="space-y-3">
            <legend class="mb-2 text-sm font-medium">{{ __('Linking') }}</legend>
            <flux:checkbox wire:model="is_linked" :label="__('Link this entry where its words appear in glossaries and lesson pages of this course')" />
            <flux:checkbox wire:model="is_case_sensitive" :label="__('Capital letters must match')" />
            <flux:checkbox wire:model="is_whole_word" :label="__('Match whole words only')" />
        </fieldset>

        <div class="flex gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save entry') }}</flux:button>
            <flux:button :href="$entryId ? route('glossary.entry', [$activity, $entryId]) : route('activities.show', $activity)" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
