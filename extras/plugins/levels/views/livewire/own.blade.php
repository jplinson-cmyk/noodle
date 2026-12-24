@php
    $points = fn (int $count): string => trans_choice('{1}1 point|[0,*]:count points', $count);
    $finishing = $course->tracksCompletion();
    $ways = $course->hasEnded() ? [] : array_filter([
        $finishing && $rules->points_activity > 0 ? __('Finish an activity: :points', ['points' => $points($rules->points_activity)]) : null,
        $hasForum && $rules->points_post > 0 ? __('Write in a forum: :points for a post', ['points' => $points($rules->points_post)])
            .' ('.trans_choice('{1}1 post a day counts|[2,*]up to :count posts a day count', $rules->posts_per_day).')' : null,
        $finishing && $rules->points_course > 0 ? __('Finish the whole course: :points', ['points' => $points($rules->points_course)]) : null,
    ]);
@endphp
<div>
    <x-page-header :title="__('Points')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Points'), 'url' => null]]" />

    <x-course-nav :course="$course" />

    <div class="grid items-start gap-4 lg:grid-cols-2">
        <div class="flex flex-col gap-4">
            <x-block :title="__('Your level')">
                <div class="mb-4 flex items-center gap-4">
                    <span aria-hidden="true" class="flex size-16 shrink-0 items-center justify-center rounded-full bg-accent-soft text-3xl font-bold text-accent-content">{{ $standing['level'] }}</span>
                    <div>
                        <p class="text-2xl font-bold">{{ __('Level :level', ['level' => $standing['level']]) }}</p>
                        <p class="text-muted">{{ $points($standing['points']) }}</p>
                    </div>
                </div>
                @include('levels::standing')
            </x-block>

            <x-block :title="__('How to earn more')">
                @if ($ways === [] && $toDo->isEmpty())
                    <p class="text-muted">{{ $course->hasEnded() ? __('This course has ended, so there is nothing more to earn.') : __('There is nothing to earn at the moment.') }}</p>
                @else
                    <ul class="flex list-disc flex-col gap-1 ps-5">
                        @foreach ($ways as $way)
                            <li>{{ $way }}</li>
                        @endforeach
                    </ul>
                    @if ($toDo->isNotEmpty())
                        <h3 class="mt-4 mb-1 font-bold">{{ __('Still to do') }}</h3>
                        <ul class="divide-y divide-line">
                            @foreach ($toDo as $activity)
                                <li class="flex items-center gap-3 py-2">
                                    <x-activity-icon :type="$activity->type" size="24" />
                                    <a href="{{ route('activities.show', $activity) }}" wire:navigate class="min-w-0 flex-1 wrap-anywhere text-accent-content hover:underline">{{ $activity->title }}</a>
                                    <span class="shrink-0 tabular-nums">{{ $points((int) $activity->level_points) }}</span>
                                </li>
                            @endforeach
                        </ul>
                    @endif
                @endif
            </x-block>
        </div>

        <div class="flex flex-col gap-4">
            <x-block :title="__('Latest points')">
                @if ($recent->isEmpty())
                    <p class="text-muted">{{ __('Nothing yet. Your first points will show here.') }}</p>
                @else
                    <ul class="divide-y divide-line">
                        @foreach ($recent as $item)
                            <li class="flex items-start justify-between gap-3 py-2">
                                <div class="min-w-0 wrap-anywhere">
                                    @if ($item['url'])
                                        <a href="{{ $item['url'] }}" wire:navigate class="text-accent-content hover:underline">{{ $item['title'] }}</a>
                                    @else
                                        {{ $item['title'] }}
                                    @endif
                                    <x-datetime :value="$item['at']" class="block text-sm text-muted" />
                                </div>
                                <span class="shrink-0 tabular-nums">{{ $points($item['points']) }}</span>
                            </li>
                        @endforeach
                    </ul>
                @endif
            </x-block>

            @if ($rules->ranking)
                <x-block :title="__('Ranking')">
                    @if ($isStudent)
                        <x-toggle wire:model.live="shown" :label="__('Show me in the ranking')" :description="$course->group_mode === 'separate'
                            ? __('The people in your groups then see your name, level and points. You can change this at any time.')
                            : __('The other students of this course then see your name, level and points. You can change this at any time.')" />
                    @endif
                    @if ($ranking->isEmpty())
                        <p class="mt-4 text-muted">{{ __('Nobody is in the ranking yet.') }}</p>
                    @else
                        <ol class="mt-4 divide-y divide-line">
                            @foreach ($ranking as $id => $row)
                                <li wire:key="place-{{ $id }}" class="flex items-center gap-3 py-2">
                                    <span class="w-8 shrink-0 text-end font-semibold tabular-nums">{{ $row['place'] }}.</span>
                                    <x-avatar :user="$people[$id]" size="32" />
                                    <span class="min-w-0 flex-1 wrap-anywhere">
                                        {{ $people[$id]->name }}
                                        @if ($id === auth()->id())
                                            <x-badge tone="info">{{ __('You') }}</x-badge>
                                        @endif
                                    </span>
                                    <span class="shrink-0 text-end text-sm">
                                        <span class="block font-semibold">{{ __('Level :level', ['level' => $rules->standing($row['points'])['level']]) }}</span>
                                        <span class="block text-muted tabular-nums">{{ $points($row['points']) }}</span>
                                    </span>
                                </li>
                            @endforeach
                        </ol>
                    @endif
                </x-block>
            @endif
        </div>
    </div>
</div>
