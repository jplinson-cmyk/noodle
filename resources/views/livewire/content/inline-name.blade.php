{{-- A name with a pencil: Enter or leaving the field saves a changed name, Escape leaves it as it was. Needs $method, $id, $name and $href (or null). --}}
<span class="inline-flex max-w-full items-start gap-1" wire:key="{{ $method }}-{{ $id }}-{{ md5($name) }}"
    x-data="{
        editing: false,
        close(save) {
            if (! this.editing) return;
            const typed = $refs.name.value;
            this.editing = false;
            $refs.name.value = @js($name);
            if (save && typed !== @js($name)) $wire.{{ $method }}({{ $id }}, typed);
        },
    }">
    <span x-show="! editing" class="min-w-0">
        @if ($href)
            <a href="{{ $href }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ $name }}</a>
        @else
            {{ $name }}
        @endif
    </span>
    <button type="button" x-show="! editing" x-ref="pencil" x-on:click="editing = true; $nextTick(() => { $refs.name.focus(); $refs.name.select() })"
        class="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted hover:text-ink max-sm:-my-2 max-sm:size-11" aria-label="{{ __('Rename :title', ['title' => $name]) }}">
        <flux:icon.pencil variant="micro" aria-hidden="true" />
    </button>
    <input type="text" x-ref="name" x-show="editing" x-cloak value="{{ $name }}" maxlength="200" enterkeyhint="done" aria-label="{{ __('New name for :title', ['title' => $name]) }}"
        class="w-72 max-w-full rounded-lg border border-line-strong bg-surface px-2 py-0.5 text-base font-normal"
        x-on:keydown.enter.prevent="close(true); $nextTick(() => $refs.pencil.focus())"
        x-on:keydown.escape.stop="close(false); $nextTick(() => $refs.pencil.focus())"
        x-on:blur="close(true)">
</span>
