@php
    $isSubsection = $type === App\Content\SubsectionType::KEY;
    $heading = $activity ? __('Edit :title', ['title' => $activity->title]) : __('Add :type', ['type' => $activityType->label()]);
    $back = $activity && ! $activityType->showsInline() ? route('activities.show', $activity) : route('courses.show', $course);
@endphp

<div>
    <x-page-header :title="$heading" :breadcrumbs="[
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ...$activity ? [['label' => $activity->title, 'url' => $back]] : [],
        ['label' => $activity ? __('Settings') : $heading, 'url' => null],
    ]">
        <x-slot:icon><x-activity-icon :type="$activityType" /></x-slot:icon>
    </x-page-header>

    @if ($activity && ! $activityType->showsInline())
        <x-tabs :label="__('Activity')" :items="[
            ['label' => $activityType->label(), 'url' => route('activities.show', $activity)],
            ['label' => __('Settings'), 'url' => route('activities.edit', $activity), 'current' => true],
            ...$activityType->staffLinks($activity),
        ]" />
    @endif

    <form wire:submit="save(true)">
        <x-form-section :title="__('General')" open>
            <div class="space-y-6">
                @if ($activityType->showsInline() && ! $isSubsection)
                    <x-markdown-editor wire:model="intro" :label="__('Text')" />
                    <flux:input wire:model="title" :label="__('Title in course index')" :description="__('Leave it empty to use the first words of the text.')" maxlength="200" />
                @else
                    <flux:input wire:model="title" :label="__('Name')" maxlength="200" required />
                    @unless ($isSubsection)
                        <x-markdown-editor wire:model="intro" :label="__('Description')" />
                        <flux:checkbox wire:model="show_description" :label="__('Show the description on the course page')" />
                    @endunless
                @endif
            </div>
        </x-form-section>

        @unless ($isSubsection)
            @unless ($activityType->placesDates())
                <x-form-section :title="__('Dates')" :open="(bool) ($opens_at || $due_at || $closes_at)">
                    @include('livewire.content.date-fields')
                </x-form-section>
            @endunless

            {{-- Brings its own form sections. --}}
            @include($activityType->settingsView())
        @endunless

        <x-form-section :title="__('Common settings')">
            <div class="space-y-6">
                <flux:select wire:model.boolean="is_visible" :label="__('Availability')">
                    <flux:select.option value="true">{{ __('Show on the course page') }}</flux:select.option>
                    <flux:select.option value="false">{{ __('Hide from students') }}</flux:select.option>
                </flux:select>

                <flux:select wire:model="section_id" :label="__('Section')">
                    @foreach ($sections as $id => $name)
                        <flux:select.option :value="$id">{{ $name }}</flux:select.option>
                    @endforeach
                </flux:select>

                @unless ($course->group_mode_forced || ! $activityType->usesGroups())
                    <flux:select wire:model="group_mode" :label="__('Group mode')">
                        <flux:select.option value="none">{{ __('No groups') }}</flux:select.option>
                        <flux:select.option value="separate">{{ __('Separate groups') }}</flux:select.option>
                        <flux:select.option value="visible">{{ __('Visible groups') }}</flux:select.option>
                    </flux:select>
                @endunless

                @if (! $isSubsection && $groupings->isNotEmpty())
                    <flux:select wire:model="grouping_id" :label="__('Grouping')" :description="__('Only the groups in it work in this activity.')">
                        <flux:select.option value="">{{ __('All groups') }}</flux:select.option>
                        @foreach ($groupings as $grouping)
                            <flux:select.option :value="$grouping->id">{{ $grouping->name }}</flux:select.option>
                        @endforeach
                    </flux:select>
                @endif
            </div>
        </x-form-section>

        <x-form-section :title="__('Restrict access')" :open="$availability['conditions'] !== []">
            @include(App\Availability\Availability::editorView)
        </x-form-section>

        @if ($activityType->completionRules() !== ['none'] && $course->tracksCompletion())
            <x-form-section :title="__('Activity completion')" open>
                <div class="space-y-6">
                    @if ($finished)
                        <x-alert tone="warning">
                            {{ trans_choice(':count student has finished this. If you change the rule, who is done is worked out again.|:count students have finished this. If you change the rule, who is done is worked out again.', $finished) }}
                        </x-alert>
                    @endif

                    <flux:radio.group wire:model="completion_rule" :label="__('Students finish this activity when they')">
                        <flux:radio value="none" :label="__('Completion is not tracked')" />
                        @foreach (array_diff($activityType->completionChoices(), ['none']) as $rule)
                            <flux:radio :value="$rule" :label="$activityType->completionLabel($rule)" />
                        @endforeach
                    </flux:radio.group>

                    <x-datetime-input wire:model="expected_completion_at" :label="__('Set a reminder in the timeline')" />
                </div>
            </x-form-section>
        @endif

        <div class="mt-6 flex flex-wrap gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save and return to course') }}</flux:button>
            @unless ($activityType->showsInline())
                <flux:button variant="primary" wire:click="save">{{ __('Save and display') }}</flux:button>
            @endunless
            <flux:button :href="$back" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
