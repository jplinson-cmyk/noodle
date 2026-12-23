@props(['status'])

@if ($status)
    <x-alert tone="success" dismissible {{ $attributes }}>{{ $status }}</x-alert>
@endif
