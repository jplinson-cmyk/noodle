{{-- The text of one notification, inside the button that opens it. --}}
<span class="min-w-0 flex-1">
    <span class="block wrap-anywhere text-ink {{ $notification->unread() ? 'font-semibold' : '' }}">{{ $notification->data['title'] ?? $notification->data['message'] ?? __('Something changed in one of your courses.') }}</span>
    @if ($notification->data['body'] ?? null)
        <span class="mt-0.5 block text-sm wrap-anywhere text-muted">{{ $short ? Str::limit($notification->data['body'], 100) : $notification->data['body'] }}</span>
    @endif
    @if ($short)
        <span class="mt-1 block text-sm text-muted">{{ $notification->created_at->diffForHumans() }}</span>
    @else
        <x-datetime :value="$notification->created_at" class="mt-1 block text-sm text-muted" />
    @endif
</span>
@if ($notification->unread())
    <x-badge tone="info">{{ __('New') }}</x-badge>
@endif
