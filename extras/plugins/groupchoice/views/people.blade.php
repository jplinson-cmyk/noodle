{{-- The names on one card of the members page. Needs $people, $canMove, $card (for the keys) and $label. --}}
<ul class="max-h-96 overflow-y-auto" aria-label="{{ $label }}" @unless ($canMove) tabindex="0" @endunless>
    @foreach ($people as $person)
        <li wire:key="{{ $card }}-{{ $person->id }}">
            @if ($canMove)
                <label class="flex min-h-11 items-center gap-3 rounded-sm px-1 py-1 hover:bg-sunk-strong">
                    <input type="checkbox" class="size-4 shrink-0" wire:model="selected" value="{{ $person->id }}">
                    <span class="min-w-0 wrap-anywhere">{{ $person->name }} <span class="text-sm text-muted">{{ $person->email }}</span></span>
                </label>
            @else
                <span class="block px-1 py-1 wrap-anywhere">{{ $person->name }} <span class="text-sm text-muted">{{ $person->email }}</span></span>
            @endif
        </li>
    @endforeach
</ul>
