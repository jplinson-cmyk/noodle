{{-- One mark with its sign and its word. Needs $status. Optional: $short hides the word from the eye, not from a screen reader. --}}
<x-badge :tone="$status->tone()" :title="$status->label()">
    <flux:icon :name="$status->icon()" variant="micro" aria-hidden="true" />
    <span @class(['sr-only' => $short ?? false])>{{ $status->label() }}</span>
</x-badge>
