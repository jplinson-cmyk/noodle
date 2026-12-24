<div class="space-y-6">
    <x-page-header :title="__('Study time')">@include('studytime::note')</x-page-header>

    @if ($courses->isEmpty())
        <x-empty-state icon="clock" :title="__('No study time yet')">{{ __('Open a course in which you are a student. The time you are busy there is added here a day later.') }}</x-empty-state>
    @else
        <div class="grid items-start gap-6 lg:grid-cols-2">
            <div class="space-y-6">
                <x-block :title="__('Last seven days')">
                    <x-slot:actions><span class="font-bold tabular-nums">{{ Addons\Studytime\StudyTime::words($week->sum('minutes')) }}</span></x-slot:actions>
                    @include('studytime::bars', ['rows' => $week, 'long' => false])
                </x-block>
                <x-block :title="__('In each course, in total')">
                    <x-slot:actions><span class="font-bold tabular-nums">{{ Addons\Studytime\StudyTime::words($courses->sum('minutes')) }}</span></x-slot:actions>
                    @include('studytime::bars', ['rows' => $courses, 'long' => true])
                </x-block>
            </div>
            <x-block :title="__('Last twelve weeks')">
                <x-slot:actions><span class="font-bold tabular-nums">{{ Addons\Studytime\StudyTime::words($weeks->sum('minutes')) }}</span></x-slot:actions>
                @include('studytime::bars', ['rows' => $weeks, 'long' => false])
            </x-block>
        </div>
    @endif

    @include('studytime::about')
</div>
