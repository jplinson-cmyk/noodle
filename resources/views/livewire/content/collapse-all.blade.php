{{-- Needs $closable (section ids) and $collapsed. --}}
<button type="button" class="rounded-sm text-accent-content hover:underline" x-on:click="flipAll(@js($closable))"
    x-text="anyOpen(@js($closable)) ? @js(__('Collapse all')) : @js(__('Expand all'))">{{ $closable->diff($collapsed)->isNotEmpty() ? __('Collapse all') : __('Expand all') }}</button>
