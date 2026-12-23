{{-- Stays at the bottom of the window, in line with the page column. The page leaves room for it. --}}
<div {{ $attributes->class('sticky-footer') }}>
    <div class="sticky-footer-inner">{{ $slot }}</div>
</div>
