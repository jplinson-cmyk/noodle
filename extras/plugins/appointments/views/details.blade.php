{{-- With whom, where and what else about one $time. The link of a video call only for people who come: $joins. --}}
<p class="text-muted wrap-anywhere">
    {{ __('With :name', ['name' => $time->host->name]) }}
    @if ($time->isOnline() && ! $joins)
        <br>{{ __('Online. You get the link when you book.') }}
    @elseif ($time->isOnline())
        <br><a href="{{ $time->place }}" target="_blank" rel="noopener noreferrer" class="text-accent-content underline underline-offset-4">{{ __('Open the online meeting') }}<span class="sr-only"> {{ __('(opens in a new window)') }}</span></a>
    @elseif ($time->place)
        <br>{{ __('Where: :place', ['place' => $time->place]) }}
    @endif
    @if ($time->note)
        <br>{{ $time->note }}
    @endif
</p>
