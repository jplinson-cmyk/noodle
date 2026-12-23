{{-- One sent version: when it arrived, its text and its files. --}}
<div class="space-y-4">
    <p class="flex flex-wrap items-center gap-2 text-sm text-muted">
        <span>{{ __('Received') }} <x-datetime :value="$version->submitted_at" /></span>
        @if ($version->isLate($dates ?? null))
            <x-badge tone="warning">{{ __('Late') }}</x-badge>
        @endif
    </p>

    @if (filled($version->body))
        <x-markdown :text="$version->body" class="wrap-anywhere" />
    @endif

    <x-file-list :files="$version->files->where('collection', 'work')" />
</div>
