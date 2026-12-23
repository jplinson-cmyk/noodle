{{-- The state of one Row, in words. Staff learn that an unsent draft exists, never what is in it. Needs $row and $assignment. --}}
@switch ($row->status())
    @case ('returned')
        <x-badge>{{ __('Returned') }}</x-badge>
        @break
    @case ('to_mark')
        <x-badge tone="info">{{ __('Submitted for grading') }}</x-badge>
        @break
    @case ('marked')
        <x-badge tone="success">{{ __('Graded') }}</x-badge>
        @break
    @case ('draft')
        <x-badge>{{ __('Draft (not submitted)') }}</x-badge>
        @break
    @default
        <x-badge>{{ $assignment->accepts_text || $assignment->accepts_files ? __('Not submitted') : __('Nothing to hand in') }}</x-badge>
@endswitch
@if ($row->sent === null && $row->points() !== null)
    <x-badge tone="success">{{ __('Graded') }}</x-badge>
@endif
@if ($row->isLate())
    <x-badge tone="warning">{{ __('Late') }}</x-badge>
@elseif ($row->isOverdue())
    <x-badge tone="danger">{{ __('Overdue') }}</x-badge>
@endif
@if ($row->current?->locked)
    <x-badge tone="warning">{{ __('Locked') }}</x-badge>
@endif
