@if ($count)
    <x-badge tone="info">{{ trans_choice(':count unread|:count unread', $count) }}</x-badge>
@endif
