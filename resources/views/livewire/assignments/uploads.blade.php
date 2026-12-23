{{-- Files chosen but not saved yet. --}}
@if ($uploads)
    <ul class="divide-y divide-line rounded-lg border border-line" aria-label="{{ __('Files to add') }}">
        @foreach ($uploads as $index => $upload)
            <li wire:key="upload-{{ $index }}" class="flex items-center gap-3 px-4 py-2 text-sm">
                <span class="min-w-0 flex-1 truncate text-ink">{{ $upload->getClientOriginalName() }}</span>
                <flux:button size="sm" variant="ghost" wire:click="discardUpload({{ $index }})" :aria-label="__('Remove :name', ['name' => $upload->getClientOriginalName()])">{{ __('Remove') }}</flux:button>
            </li>
        @endforeach
    </ul>
@endif
