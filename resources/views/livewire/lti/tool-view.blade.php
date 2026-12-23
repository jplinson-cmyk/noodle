<section aria-label="{{ __('External tool') }}" class="space-y-4">
    @if (! $tool)
        <x-alert tone="warning">
            {{ __('This tool is not available in this course.') }}
            @can('update', $activity)
                <a href="{{ route('activities.edit', $activity) }}" wire:navigate class="underline">{{ __('Choose another tool') }}</a>
            @endcan
        </x-alert>
    @else
        <p class="text-sm text-muted">
            {{ __('This opens :tool on another site.', ['tool' => $tool->name]) }}
            {{ match (true) {
                $tool->shares_name && $tool->shares_email => __('It receives your name and e-mail address.'),
                $tool->shares_name => __('It receives your name.'),
                $tool->shares_email => __('It receives your e-mail address.'),
                default => __('It does not receive your name or e-mail address.'),
            } }}
        </p>

        @if ($container === 'embed')
            {{-- The sandbox stops the tool from replacing this page. --}}
            <iframe src="{{ route('lti.launch', $activity) }}" title="{{ $activity->title }}" class="h-[75vh] min-h-96 w-full rounded-md border border-line bg-white"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-storage-access-by-user-activation"
                allow="fullscreen; clipboard-write" allowfullscreen></iframe>
            <flux:button size="sm" icon:trailing="arrow-top-right-on-square" :href="route('lti.launch', $activity)" target="_blank" rel="noopener">{{ __('Open in a new tab') }}</flux:button>
        @else
            <flux:button variant="primary" :href="route('lti.launch', $activity)" :target="$container === 'window' ? '_blank' : null" rel="noopener" :icon:trailing="$container === 'window' ? 'arrow-top-right-on-square' : null">
                {{ __('Open :tool', ['tool' => $tool->name]) }}@if ($container === 'window')<span class="sr-only"> {{ __('(opens in a new tab)') }}</span>@endif
            </flux:button>
        @endif
    @endif
</section>
