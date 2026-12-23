<div>
    <x-page-header :title="__('Course completion')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Course completion'), 'url' => null]]" />

    <x-course-nav :course="$course" />

    <x-card class="max-w-2xl space-y-4">
        <p class="flex flex-wrap items-center gap-2">
            <span class="font-medium">{{ __('Status') }}</span>
            @if ($enrolment->completed_at)
                <x-badge tone="success">{{ __('Complete') }}</x-badge>
                <x-datetime :value="$enrolment->completed_at" />
            @else
                <x-badge>{{ in_array(true, $met, true) ? __('In progress') : __('Not yet started') }}</x-badge>
            @endif
        </p>

        <div>
            <flux:heading level="2">{{ $course->completion_criteria['match'] === 'any' ? __('One of these is needed') : __('All of these are needed') }}</flux:heading>
            <ul class="mt-2 space-y-2">
                @foreach ($labels as $key => $label)
                    <li class="flex items-center gap-2">
                        <flux:icon :name="$met[$key] ? 'check-circle' : 'minus-circle'" variant="mini" @class(['shrink-0', 'text-success' => $met[$key], 'text-muted' => ! $met[$key]]) aria-hidden="true" />
                        <span>{{ $label }}</span>
                        <span class="text-sm text-muted">{{ $met[$key] ? __('Done') : __('To do') }}</span>
                    </li>
                @endforeach
            </ul>
        </div>

        @if ($enrolment->exists && App\Courses\CourseCompletion::allowsSelf($course) && $enrolment->self_completed_at === null)
            <flux:button variant="primary" wire:click="complete" wire:confirm="{{ __('Mark this course as complete? You cannot take this back.') }}">{{ __('Mark course complete') }}</flux:button>
        @endif
    </x-card>
</div>
