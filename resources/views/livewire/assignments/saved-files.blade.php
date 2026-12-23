{{-- Saved files that may still be removed. --}}
@if ($files->isNotEmpty())
    <ul class="divide-y divide-line rounded-lg border border-line" aria-label="{{ $label }}">
        @foreach ($files as $file)
            <li wire:key="saved-{{ $file->id }}" class="flex items-center gap-3 px-4 py-2 text-sm">
                <a href="{{ route('files.show', $file) }}" target="_blank" class="min-w-0 flex-1 truncate font-medium text-ink underline-offset-4 hover:underline">{{ $file->name }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
                <flux:button size="sm" variant="ghost" wire:click="removeFile({{ $file->id }})" wire:confirm="{{ __('Remove :name?', ['name' => $file->name]) }}" :aria-label="__('Remove :name', ['name' => $file->name])">{{ __('Remove') }}</flux:button>
            </li>
        @endforeach
    </ul>
@endif
