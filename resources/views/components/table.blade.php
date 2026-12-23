{{-- The head slot takes plain <th> cells or whole <tr> rows. The scroll area is focusable so keyboards can reach wide tables. --}}
<div class="relative overflow-x-auto rounded-md border border-line bg-surface" tabindex="0" role="region" aria-label="{{ $attributes->get('aria-label', __('Table')) }}">
    <table {{ $attributes->except('aria-label')->class('data-table') }}>
        @isset($head)
            <thead>
                @if (str_contains((string) $head, '<tr'))
                    {{ $head }}
                @else
                    <tr>{{ $head }}</tr>
                @endif
            </thead>
        @endisset
        <tbody>{{ $slot }}</tbody>
    </table>
</div>
