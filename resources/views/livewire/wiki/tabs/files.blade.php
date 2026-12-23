<div class="max-w-3xl space-y-4">
    @if ($files->isEmpty())
        <x-empty-state icon="paper-clip" :title="__('No files on this page')" />
    @else
        <ul class="divide-y divide-line rounded-md border border-line bg-surface">
            @foreach ($files as $file)
                <li wire:key="file-{{ $file->id }}" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                    <flux:icon :name="$file->icon()" variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                    <div class="min-w-0 flex-1">
                        <a href="{{ $file->url() }}" target="_blank" class="font-medium wrap-anywhere text-accent-content hover:underline">{{ $file->name }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
                        <span class="block text-sm text-muted">{{ $file->sizeLabel() }}, {{ $file->uploader->name }}, <x-datetime :value="$file->created_at" /></span>
                        @if ($canWrite)
                            <span class="block text-sm text-muted">{{ __('To use it in the text, paste:') }} <code class="wrap-anywhere">{{ $file->kind() === 'image' ? '!' : '' }}[{{ str_replace(['[', ']'], '', $file->name) }}]({{ $file->url() }})</code></span>
                        @endif
                    </div>
                    @if ($canModerate || ($canWrite && $file->uploaded_by === auth()->id()))
                        <flux:button size="sm" variant="ghost" wire:click="removeFile({{ $file->id }})" wire:confirm="{{ __('Delete this file for good? Pages that use it will no longer show it.') }}" :aria-label="__('Delete :name', ['name' => $file->name])">{{ __('Delete') }}</flux:button>
                    @endif
                </li>
            @endforeach
        </ul>
    @endif

    @if ($canWrite)
        <form wire:submit="addFiles" class="space-y-4">
            <x-file-input :course="$activity->course" :label="__('Add files')" multiple wire:model="uploads" />
            @foreach ($errors->get('uploads.*') as $messages)
                <p role="alert" class="text-sm font-medium text-danger">{{ $messages[0] }}</p>
            @endforeach
            <flux:button type="submit" variant="primary" wire:loading.attr="disabled" wire:target="uploads, addFiles">{{ __('Save files') }}</flux:button>
        </form>
    @endif
</div>
