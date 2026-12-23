{{-- The "..." of one row in the course index. A menu for every row would double the size of the page, so a menu comes when its button is pressed. Needs $row, $label, $view and $with. --}}
@if ($menuFor === $row)
    <span wire:key="menu-{{ $row }}" x-init="$nextTick(() => $el.querySelector('button').click())">@include($view, $with)</span>
@else
    <button type="button" wire:key="open-{{ $row }}" wire:click="$set('menuFor', '{{ $row }}')" aria-haspopup="menu" aria-label="{{ $label }}"
        class="flex size-8 shrink-0 items-center justify-center rounded-md text-muted hover:text-ink"><flux:icon.ellipsis-vertical variant="mini" aria-hidden="true" /></button>
@endif
