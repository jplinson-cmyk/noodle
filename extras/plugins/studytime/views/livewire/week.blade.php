<x-block :title="__('Study time this week')">
    @if ($week->sum('minutes') === 0)
        <p class="text-muted">{{ __('No study time in the last seven days.') }}</p>
    @else
        <p class="mb-3">{{ __('Last seven days:') }} <span class="font-bold tabular-nums">{{ Addons\Studytime\StudyTime::words($week->sum('minutes')) }}</span></p>
        @include('studytime::bars', ['rows' => $week, 'long' => false])
    @endif
    <p class="mt-3 text-sm text-muted">@include('studytime::note')</p>
    <p class="mt-1 text-sm"><a href="{{ route('studytime.mine') }}" wire:navigate class="text-accent-content hover:underline">{{ __('All my study time, and how it is counted') }}</a></p>
</x-block>
