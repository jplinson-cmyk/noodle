@props(['label', 'description' => null, 'rows' => 8])

@php
    $model = $attributes->wire('model')->value();
    $id = $attributes->get('id', 'markdown-'.str_replace('.', '-', (string) $model));
@endphp

<div
    x-data="markdownEditor(@js(route('markdown.preview')), @js(csrf_token()))"
    {{ $attributes->only('class') }}
    data-flux-field
>
    <label for="{{ $id }}" data-flux-label class="text-ink">{{ $label }}</label>

    @if ($description)
        <p id="{{ $id }}-description" data-flux-description class="text-sm text-muted">{{ $description }}</p>
    @endif

    <div class="overflow-hidden rounded-lg border border-line-strong bg-surface focus-within:border-accent-content">
        <div class="flex flex-wrap items-center gap-1 border-b border-line bg-sunk p-1" role="group" aria-label="{{ __('Formatting') }}">
            <flux:button size="sm" variant="ghost" icon="h2" x-on:click="prefix('## ')" x-bind:disabled="previewing" :aria-label="__('Heading')" />
            <flux:button size="sm" variant="ghost" icon="bold" x-on:click="wrap('**')" x-bind:disabled="previewing" :aria-label="__('Bold')" />
            <flux:button size="sm" variant="ghost" icon="italic" x-on:click="wrap('_')" x-bind:disabled="previewing" :aria-label="__('Italic')" />
            <flux:button size="sm" variant="ghost" icon="link" x-on:click="wrap('[', '](https://)')" x-bind:disabled="previewing" :aria-label="__('Link')" />
            <flux:button size="sm" variant="ghost" icon="list-bullet" x-on:click="prefix('- ')" x-bind:disabled="previewing" :aria-label="__('List')" />
            <flux:button size="sm" variant="ghost" icon="eye" class="ms-auto" x-on:click="togglePreview()" x-bind:aria-pressed="previewing.toString()">{{ __('Preview') }}</flux:button>
        </div>

        <textarea
            {{ $attributes->except(['class', 'id'])->merge(['rows' => $rows]) }}
            id="{{ $id }}"
            x-ref="text"
            x-show="! previewing"
            @if ($description) aria-describedby="{{ $id }}-description" @endif
            @error($model) aria-invalid="true" aria-errormessage="{{ $id }}-error" @enderror
            class="block w-full resize-y bg-transparent px-3 py-2.5 leading-relaxed text-ink"
        ></textarea>

        <div wire:ignore>
            <div x-show="previewing" x-cloak x-html="html" tabindex="0" role="region" aria-label="{{ __('Preview') }}" class="reading min-h-40 px-3 py-2.5"></div>
        </div>
    </div>

    <p class="text-xs text-muted">{{ __('You can use Markdown. HTML is removed.') }}</p>

    <flux:error :name="$model" id="{{ $id }}-error" class="mt-0!" />
</div>
