{{-- A sortable column heading. Needs $column, $label and the component's $sort, $direction and sortBy(). --}}
<button type="button" wire:click="sortBy('{{ $column }}')" class="inline-flex items-center gap-1 text-accent-content">
    {{ $label }}
    @if ($sort === $column)
        <flux:icon :name="$direction === 'desc' ? 'arrow-down' : 'arrow-up'" variant="micro" aria-hidden="true" />
    @endif
</button>
