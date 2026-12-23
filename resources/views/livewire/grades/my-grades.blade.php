@use('App\Grades\GradeBook')

<div class="space-y-4">
    <x-page-header
        :title="$course->title"
        :breadcrumbs="[
            ['label' => __('My courses'), 'url' => route('my.courses')],
            ['label' => $course->code, 'url' => route('courses.show', $course)],
            ['label' => __('Grades'), 'url' => null],
        ]"
    />
    <x-course-nav :course="$course" />

    <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="text-2xl font-bold">{{ __('User report') }}</h2>
        <flux:button :href="route('grades.overview')" wire:navigate>{{ __('Grades in all my courses') }}</flux:button>
    </div>

    @if ($items->isEmpty())
        <x-empty-state icon="chart-bar" :title="__('No grades yet')">
            {{ __('Marks appear here once your teacher releases them.') }}
        </x-empty-state>
    @else
        <p class="text-muted">
            @if ($totals['kept'] ?? false)
                {{ __('Your totals appear once all your grades are released.') }}
            @elseif ($totals['percent'] === null)
                {{ __('Nothing that counts towards your total has been marked yet.') }}
            @else
                {{ __('Total so far: :percent. :share of the released work is marked. Work without a mark is not counted yet.', ['percent' => GradeBook::percent($totals['percent']), 'share' => GradeBook::percent($totals['marked_share'])]) }}
            @endif
        </p>
        @include('livewire.grades.partials.report', ['staff' => false])
    @endif
</div>
