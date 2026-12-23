<x-block :title="__('Private files')">
    @if ($files->isEmpty())
        <p class="text-muted">{{ __('No files yet') }}</p>
    @else
        <x-file-list :files="$files" />
    @endif
    <p class="mt-3 text-sm"><a href="{{ route('user.files') }}" wire:navigate class="text-accent-content hover:underline">{{ __('Manage private files') }}</a></p>
</x-block>
