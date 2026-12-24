{{-- Decoration: the name of the section always stands beside it. $tile: a Tile. The six colour classes are in Noodle's css, because x-activity-icon uses them. --}}
<span aria-hidden="true" class="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-current/10 text-kind-{{ $tile->colour }}">
    <flux:icon :name="$tile->icon" class="size-6" />
</span>
