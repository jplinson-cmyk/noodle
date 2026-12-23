{{-- One setting: label left, field right, stacked on a phone. Give the field inside the id you pass as `for`. --}}
@props(['label' => null, 'for' => null, 'help' => null, 'required' => false, 'error' => null])

<div {{ $attributes->class('form-row') }}>
    <div class="flex items-start gap-1 md:pt-2">
        @if ($label && $for)
            <label for="{{ $for }}" class="min-w-0 wrap-anywhere">{{ $label }}</label>
        @elseif ($label)
            <span class="min-w-0 wrap-anywhere">{{ $label }}</span>
        @endif
        @if ($required)
            <span class="required-mark mt-1 ms-0.5!" role="img" aria-label="{{ __('Required') }}"></span>
        @endif
        @if ($help)
            <x-help :text="$help" :label="__('Help with :field', ['field' => $label])" />
        @endif
    </div>
    <div class="min-w-0">
        {{ $slot }}
        @if ($error)
            <flux:error :name="$error" />
        @endif
    </div>
</div>
