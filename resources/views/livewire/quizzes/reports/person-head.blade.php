{{-- Headings of the columns Grades and Responses share. --}}
@php $ariaSort = fn (string $column) => $sort === $column ? ($direction === 'desc' ? 'descending' : 'ascending') : 'none'; @endphp
<th scope="col" aria-sort="{{ $ariaSort('name') }}">@include('livewire.reports.sort-button', ['column' => 'name', 'label' => __('Name')])</th>
@foreach (['email' => __('Email address'), 'state' => __('State'), 'started' => __('Started on'), 'completed' => __('Completed on'), 'duration' => __('Time taken')] as $column => $label)
    @continue(! in_array($column, $columns, true))
    @if (in_array($column, ['state', 'duration'], true))
        <th scope="col">{{ $label }}</th>
    @else
        <th scope="col" aria-sort="{{ $ariaSort($column) }}">@include('livewire.reports.sort-button')</th>
    @endif
@endforeach
@if (in_array('grade', $columns, true))
    <th scope="col" aria-sort="{{ $ariaSort('grade') }}">@include('livewire.reports.sort-button', ['column' => 'grade', 'label' => __('Grade/:max', ['max' => number_format($maximum, $quiz->decimals_grade)])])</th>
@endif
