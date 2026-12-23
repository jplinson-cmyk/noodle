<div>
    <x-page-header :title="__('Grades')" />

    @if ($studying->isEmpty() && $marking->isEmpty())
        <x-empty-state icon="chart-bar" :title="__('No grades yet')">
            {{ __('Grades appear here for the courses you study or teach. Open any other gradebook from its course page.') }}
            <x-slot:actions>
                <flux:button :href="route('courses.index')" wire:navigate>{{ __('Go to courses') }}</flux:button>
            </x-slot:actions>
        </x-empty-state>
    @endif

    @if ($studying->isNotEmpty())
        <section class="mb-10" aria-labelledby="studying">
            <h2 id="studying" class="mb-3 text-lg font-semibold text-ink">{{ __('Courses you study') }}</h2>
            <x-table :aria-label="__('Courses you study')">
                <x-slot:head>
                    <th scope="col">{{ __('Course') }}</th>
                    <th scope="col">{{ __('Total so far') }}</th>
                    <th scope="col">{{ __('Released work marked') }}</th>
                </x-slot:head>
                @foreach ($studying as $course)
                    <tr wire:key="studying-{{ $course->id }}">
                        <th scope="row" class="text-start font-medium">
                            <a href="{{ route('grades.mine', $course) }}" wire:navigate class="rounded-sm text-ink underline underline-offset-4">{{ $course->title }}</a>
                        </th>
                        <td class="tabular-nums">{{ \App\Grades\GradeBook::percent($totals[$course->id]['percent'] ?? null) }}</td>
                        <td class="tabular-nums">{{ \App\Grades\GradeBook::percent($totals[$course->id]['marked_share'] ?? 0) }}</td>
                    </tr>
                @endforeach
            </x-table>
        </section>
    @endif

    @if ($marking->isNotEmpty())
        <section aria-labelledby="marking">
            <h2 id="marking" class="mb-3 text-lg font-semibold text-ink">{{ __('Courses you mark') }}</h2>
            <x-table :aria-label="__('Courses you mark')">
                <x-slot:head>
                    <th scope="col">{{ __('Course') }}</th>
                    <th scope="col">{{ __('Code') }}</th>
                </x-slot:head>
                @foreach ($marking as $course)
                    <tr wire:key="marking-{{ $course->id }}">
                        <th scope="row" class="text-start font-medium">
                            <a href="{{ route('grades.course', $course) }}" wire:navigate class="rounded-sm text-ink underline underline-offset-4">{{ $course->title }}</a>
                        </th>
                        <td>{{ $course->code }}</td>
                    </tr>
                @endforeach
            </x-table>
        </section>
    @endif
</div>
