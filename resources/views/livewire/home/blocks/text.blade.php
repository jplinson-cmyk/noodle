<x-block :title="filled($config['title'] ?? '') ? $config['title'] : __('Text')">
    @if (filled($config['body'] ?? ''))
        <x-markdown :text="$config['body']" />
    @else
        <p class="text-muted">{{ __('Empty. Choose Configure to write something here.') }}</p>
    @endif
</x-block>
