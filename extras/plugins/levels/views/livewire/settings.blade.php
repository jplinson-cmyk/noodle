<div>
    <x-page-header :title="__('Points settings')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Points settings'), 'url' => null]]">
        {{ __('Students get points for what they do in this course, and go up in level.') }}
    </x-page-header>

    <x-course-nav :course="$course" />

    @unless ($course->tracksCompletion())
        <x-alert tone="warning" class="mb-4">
            {{ __('Completion tracking is off for this course, so activities cannot be finished and only forum posts give new points.') }}
            <a href="{{ route('courses.edit', $course) }}" wire:navigate class="underline">{{ __('Open the course settings') }}</a>
        </x-alert>
    @endunless

    <form wire:submit="save">
        <x-form-section :title="__('General')" open>
            <flux:checkbox wire:model="settings.is_on" :label="__('Give points in this course')" :description="__('Students then find a page Points in the course menu. What they did before counts too.')" />
            <flux:checkbox wire:model="settings.ranking" :label="__('Show a ranking to students')" :description="__('Only students who say yes on their own Points page are in it. With separate groups they see their own groups only.')" />
        </x-form-section>

        <x-form-section :title="__('Points')" open>
            <flux:input type="number" min="0" max="1000" required wire:model="settings.points_activity" :label="__('For a finished activity')" class="w-36!" />
            <flux:input type="number" min="0" max="1000" required wire:model="settings.points_post" :label="__('For a forum post')" class="w-36!" />
            <flux:input type="number" min="1" max="100" required wire:model="settings.posts_per_day" :label="__('Forum posts that count per day')" class="w-36!" />
            <flux:input type="number" min="0" max="10000" required wire:model="settings.points_course" :label="__('For finishing the course')" class="w-36!" />
            <p class="text-sm text-muted">{{ __('0 means no points. A new number also counts for what students did before.') }}</p>
        </x-form-section>

        <x-form-section :title="__('Levels')" open>
            <flux:input type="number" min="1" max="10000" required wire:model.live.debounce.500ms="settings.points_second_level" :label="__('Points for level 2')" class="w-36!" />
            <p class="text-sm text-muted" role="status">
                {{ __('Each level takes a little more than the one before.') }}
                @foreach ($starts as $level => $start)
                    {{ __('Level :level starts at :points.', ['level' => $level, 'points' => $start]) }}
                @endforeach
            </p>
        </x-form-section>

        <x-form-section :title="__('Other points for one activity')" :open="array_filter($own, fn ($points) => filled($points)) !== []">
            @if ($sections->isEmpty())
                <p class="text-muted">{{ __('No activity in this course has completion conditions, so none can be finished. Set them in the settings of an activity.') }}</p>
            @else
                <p class="text-sm text-muted">{{ __('Leave a field empty for the standard number.') }}</p>
                @foreach ($sections as $activities)
                    <fieldset wire:key="section-{{ $activities->first()->section_id }}" class="space-y-4">
                        <legend class="mb-2 font-bold wrap-anywhere">{{ $activities->first()->section->title }}</legend>
                        @foreach ($activities as $activity)
                            <flux:input type="number" min="0" max="1000" wire:model="own.{{ $activity->id }}" :label="$activity->title" :placeholder="__('Standard')" class="w-36!" wire:key="activity-{{ $activity->id }}" />
                        @endforeach
                    </fieldset>
                @endforeach
            @endif
        </x-form-section>

        <x-sticky-footer>
            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                <flux:button :href="route('courses.show', $course)" wire:navigate>{{ __('Cancel') }}</flux:button>
            </div>
        </x-sticky-footer>
    </form>
</div>
