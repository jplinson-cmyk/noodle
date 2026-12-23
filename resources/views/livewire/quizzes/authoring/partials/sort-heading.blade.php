<th scope="col" class="{{ $class }}" aria-sort="{{ $sort !== $column ? 'none' : ($descending ? 'descending' : 'ascending') }}">
    <button type="button" wire:click="sortBy('{{ $column }}')" class="flex items-center gap-1 font-semibold hover:underline">
        {{ $label }}
        @if ($sort === $column)
            <flux:icon :name="$descending ? 'chevron-down' : 'chevron-up'" variant="micro" aria-hidden="true" />
        @endif
    </button>
</th>
