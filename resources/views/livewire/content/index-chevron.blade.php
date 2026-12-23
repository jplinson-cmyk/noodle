{{-- Opens and closes a section or subsection in the course index. Needs $id (of the section), $name and $collapsed. --}}
<button type="button" class="flex size-7 shrink-0 items-center justify-center rounded-sm" x-on:click="flip({{ $id }})"
    aria-expanded="{{ in_array($id, $collapsed, true) ? 'false' : 'true' }}" x-bind:aria-expanded="! collapsed.includes({{ $id }})" aria-controls="index-{{ $id }}" aria-label="{{ $name }}">
    <span class="transition-transform" x-bind:class="collapsed.includes({{ $id }}) && '-rotate-90 rtl:rotate-90'"><flux:icon.chevron-down variant="micro" aria-hidden="true" /></span>
</button>
