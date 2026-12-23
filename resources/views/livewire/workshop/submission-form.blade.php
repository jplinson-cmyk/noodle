<div>
    @include('livewire.workshop.header', ['here' => $this->heading()])

    <x-card class="space-y-6">
        <h2 class="text-xl font-bold text-ink">{{ $this->heading() }}</h2>

        @if (! $example && filled($workshop->submission_instructions))
            <x-markdown :text="$workshop->submission_instructions" />
        @endif

        <form wire:submit="save" class="space-y-6">
            <flux:input wire:model="title" :label="__('Title')" maxlength="200" required />

            @if ($workshop->text_mode !== 'off')
                <x-markdown-editor wire:model="body" :label="$workshop->text_mode === 'required' && ! $example ? __('Your text (required)') : __('Text')" rows="12" />
            @endif

            @if ($workshop->files_mode !== 'off')
                @if ($files->isNotEmpty() || $uploads)
                    <ul class="divide-y divide-line rounded-md border border-line" aria-label="{{ __('Files') }}">
                        @foreach ($files as $file)
                            <li wire:key="file-{{ $file->id }}" class="flex items-center gap-3 px-4 py-2">
                                <span class="min-w-0 flex-1 truncate">{{ $file->name }}</span>
                                <flux:button size="sm" variant="ghost" wire:click="removeFile({{ $file->id }})" :aria-label="__('Remove :name', ['name' => $file->name])">{{ __('Remove') }}</flux:button>
                            </li>
                        @endforeach
                        @foreach ($uploads as $index => $upload)
                            <li wire:key="new-{{ $index }}" class="flex items-center gap-3 px-4 py-2">
                                <span class="min-w-0 flex-1 truncate">{{ $upload->getClientOriginalName() }} <span class="text-muted">{{ __('(new)') }}</span></span>
                                <flux:button size="sm" variant="ghost" wire:click="discardUpload({{ $index }})" :aria-label="__('Remove :name', ['name' => $upload->getClientOriginalName()])">{{ __('Remove') }}</flux:button>
                            </li>
                        @endforeach
                    </ul>
                @endif
                <x-file-input wire:model="uploads" multiple :label="$workshop->files_mode === 'required' && ! $example ? __('Add files (required)') : __('Add files')"
                    :description="trans_choice('{1}1 file, up to :size MB.|[2,*]Up to :count files, :size MB each.', $workshop->max_files, ['size' => App\Files\AllowedFile::limit($activity->course)])" />
            @endif

            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary" wire:loading.attr="disabled" wire:target="uploads">{{ $example ? __('Save and assess') : __('Save changes') }}</flux:button>
                <flux:button :href="route('activities.show', $activity)" wire:navigate>{{ __('Cancel') }}</flux:button>
                @if ($canDelete)
                    <flux:button variant="danger" class="ms-auto" wire:click="deleteSubmission" wire:confirm="{{ $example ? __('Delete this example and every assessment of it? This cannot be undone.') : __('Delete your submission? This cannot be undone.') }}">{{ __('Delete') }}</flux:button>
                @endif
            </div>
        </form>
    </x-card>
</div>
