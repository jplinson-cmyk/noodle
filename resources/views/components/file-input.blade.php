@props(['label', 'description' => null, 'multiple' => false, 'course' => null])

@php
    $model = $attributes->wire('model')->value();
    $id = $attributes->get('id', 'file-'.str_replace('.', '-', (string) $model));
@endphp

<div
    x-data="fileInput"
    x-on:livewire-upload-start="failed = false; progress = 0"
    x-on:livewire-upload-progress="progress = $event.detail.progress"
    x-on:livewire-upload-finish="progress = null"
    x-on:livewire-upload-cancel="progress = null"
    x-on:livewire-upload-error="failed = true; progress = null"
    {{ $attributes->only('class') }}
    data-flux-field
>
    <label for="{{ $id }}" data-flux-label class="text-ink">{{ $label }}</label>

    <p id="{{ $id }}-description" data-flux-description class="text-sm text-muted">
        {{ $description ?? __('Up to :size MB each.', ['size' => \App\Files\AllowedFile::limit($course)]) }}
    </p>

    <input
        type="file"
        {{ $attributes->except(['class', 'id']) }}
        id="{{ $id }}"
        @if ($multiple) multiple @endif
        aria-describedby="{{ $id }}-description"
        @if ($errors->has($model) || $errors->has($model.'.*')) aria-invalid="true" aria-errormessage="{{ $id }}-error" @endif
        class="w-full cursor-pointer rounded-lg border border-line-strong bg-surface text-sm text-muted file:me-4 file:cursor-pointer file:border-0 file:border-e file:border-solid file:border-line file:bg-neutral-soft file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-ink"
    />

    <div x-show="progress !== null" x-cloak class="flex items-center gap-3 text-sm text-muted">
        <div class="strand flex-1" aria-hidden="true"><div class="strand-done" x-bind:style="`width: ${progress ?? 0}%`"></div></div>
        <span role="status">{{ __('Uploading') }} <span x-text="(progress ?? 0) + '%'"></span></span>
    </div>
    <p x-show="failed" x-cloak role="alert" class="text-sm font-medium text-danger">
        {{ __('The upload failed. Check the file size and type, then try again.') }}
    </p>

    <flux:error :name="$model" id="{{ $id }}-error" class="mt-0!" />
</div>
