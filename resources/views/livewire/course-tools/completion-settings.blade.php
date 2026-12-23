<div>
    <x-page-header :title="__('Course completion')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Course completion'), 'url' => null]]">
        {{ __('Choose what a student has to do before the course counts as finished.') }}
    </x-page-header>

    <x-course-nav :course="$course" />

    @unless ($course->completion_enabled)
        <x-alert tone="warning" class="mb-4">
            {{ __('Completion tracking is off for this course, so nothing below is checked.') }}
            <a href="{{ route('courses.edit', $course) }}" wire:navigate class="underline">{{ __('Turn it on in the settings') }}</a>
        </x-alert>
    @endunless

    @if ($finished > 0)
        <x-alert class="mb-4">{{ trans_choice(':count student has finished this course. Saving checks them again, so that can change.|:count students have finished this course. Saving checks them again, so that can change.', $finished) }}</x-alert>
    @endif

    <form wire:submit="save">
        <x-form-section :title="__('General')" open>
            <flux:select wire:model="match" :label="__('Completion requirements')">
                <option value="all">{{ __('Course is complete when ALL conditions are met') }}</option>
                <option value="any">{{ __('Course is complete when ANY of the conditions are met') }}</option>
            </flux:select>
            <p class="text-sm text-muted">{{ __('With no condition below, a course is finished when every activity with completion tracking is done.') }}</p>
        </x-form-section>

        <x-form-section :title="__('Condition: Activity completion')" open>
            @if ($dropped)
                <x-alert tone="warning">{{ __('Students cannot do any of the activities chosen before: they are hidden or no longer track completion. This condition is left out until you choose others.') }}</x-alert>
            @endif
            @if ($sections->isEmpty())
                <p class="text-muted">{{ __('No activity in this course has completion tracking. Turn it on in the settings of an activity.') }}</p>
            @else
                @foreach ($sections as $activities)
                    <flux:checkbox.group wire:model="activityIds" :label="$activities->first()->section->title" wire:key="section-{{ $activities->first()->section_id }}">
                        @foreach ($activities as $activity)
                            <flux:checkbox :value="(string) $activity->id" :label="$activity->title" wire:key="activity-{{ $activity->id }}" />
                        @endforeach
                    </flux:checkbox.group>
                @endforeach
                <flux:error name="activityIds.*" />

                <flux:select wire:model="activityMatch" :label="__('Condition requires')">
                    <option value="all">{{ __('ALL selected activities to be completed') }}</option>
                    <option value="any">{{ __('ANY selected activity to be completed') }}</option>
                </flux:select>
            @endif
        </x-form-section>

        <x-form-section :title="__('Condition: Date')" :open="$dateOn">
            <flux:checkbox wire:model.live="dateOn" :label="__('Student must stay enrolled until a date')" />
            @if ($dateOn)
                <x-datetime-input wire:model="date" :label="__('Until')" />
            @endif
        </x-form-section>

        <x-form-section :title="__('Condition: Course grade')" :open="$gradeOn">
            <flux:checkbox wire:model.live="gradeOn" :label="__('Student needs a course total')" />
            @if ($gradeOn)
                <flux:input type="number" min="0" max="100" step="any" wire:model="grade" :label="__('At least (%)')" :description="__('Only released marks count.')" />
            @endif
        </x-form-section>

        <x-form-section :title="__('Condition: Manual self completion')" :open="$self">
            <flux:checkbox wire:model="self" :label="__('Student marks the course complete')" :description="__('Students get a Course completion page in the course menu, with a button.')" />
        </x-form-section>

        <x-sticky-footer>
            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                <flux:button :href="route('courses.show', $course)" wire:navigate>{{ __('Cancel') }}</flux:button>
            </div>
        </x-sticky-footer>
    </form>
</div>
