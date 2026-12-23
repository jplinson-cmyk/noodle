@props(['value'])

@if ($value)
    <time datetime="{{ $value->toIso8601String() }}" {{ $attributes }}>{{ \App\Support\LocalTime::display($value, auth()->user()) }}</time>
@else
    <span {{ $attributes }}>&ndash;</span>
@endif
