{{-- One page of students with what they received and gave. Expects $students, $work, $given, $assessing, $workshop, $item and $phase. --}}
@use('App\Enums\WorkshopPhase')
@use('App\Workshop\Grading')
@php
    $graded = $phase !== WorkshopPhase::Submission;
    $second = $workshop->assessmentItem;
    $show = fn (?float $points) => $points === null ? '–' : (string) $points;
@endphp

@if ($students->isEmpty())
    <x-empty-state icon="users" :title="__('No students here yet')" />
@else
    <x-table :aria-label="$graded ? __('Grades report') : __('Submissions report')">
        <x-slot:head>
            <th scope="col">{{ __('Name') }}</th>
            <th scope="col">{{ __('Submission') }}</th>
            @if ($graded)
                <th scope="col">{{ __('Grades received') }}</th>
                <th scope="col">{{ __('Grade for submission') }} <span class="block font-normal text-muted">{{ __('of :max', ['max' => (float) $item->max_points]) }}</span></th>
                <th scope="col">{{ __('Grades given') }}</th>
                @if ($second)
                    <th scope="col">{{ __('Grade for assessment') }} <span class="block font-normal text-muted">{{ __('of :max', ['max' => (float) $second->max_points]) }}</span></th>
                @endif
            @endif
        </x-slot:head>

        @foreach ($students as $student)
            @php($sent = $work->get($student->id))
            <tr wire:key="student-{{ $student->id }}">
                <th scope="row">{{ $student->name }}</th>
                <td>
                    @if ($sent)
                        <a href="{{ route('workshops.submission', [$activity, $sent->id]) }}" wire:navigate class="wrap-anywhere text-accent-content hover:underline">{{ $sent->title }}</a>
                        <span class="block text-sm text-muted"><x-datetime :value="$sent->submitted_at" /></span>
                        @if ($activity->due_at && $sent->submitted_at->gt($activity->due_at))
                            <x-badge tone="warning">{{ __('Late') }}</x-badge>
                        @endif
                    @else
                        <span class="text-muted">{{ __('No submission') }}</span>
                    @endif
                </td>
                @if ($graded)
                    <td>
                        <ul class="space-y-1 tabular-nums">
                            @foreach ($sent->assessments ?? [] as $one)
                                <li>
                                    {{ $show($one->assessed_at ? Grading::points((float) $one->percent, $item) : null) }}
                                    @if ($second && $one->finalQuality() !== null)
                                        <span class="text-muted">({{ $show(Grading::points($one->finalQuality(), $second)) }})</span>
                                    @endif
                                    <span class="text-sm text-muted">{{ __('from :name', ['name' => $one->user->name]) }}</span>
                                </li>
                            @endforeach
                        </ul>
                    </td>
                    <td class="tabular-nums">
                        {{ $show(Grading::points($sent?->finalPercent(), $item)) }}
                        @if ($sent?->override_percent !== null)
                            <x-badge>{{ __('Changed by staff') }}</x-badge>
                        @endif
                    </td>
                    <td>
                        <ul class="space-y-1 tabular-nums">
                            @foreach ($given->get($student->id, []) as $one)
                                <li>
                                    {{ $show($one->assessed_at ? Grading::points((float) $one->percent, $item) : null) }}
                                    @if ($second && $one->finalQuality() !== null)
                                        <span class="text-muted">({{ $show(Grading::points($one->finalQuality(), $second)) }})</span>
                                    @endif
                                    <span class="text-sm text-muted">{{ __('to :name', ['name' => $one->submission->user->name]) }}</span>
                                </li>
                            @endforeach
                        </ul>
                    </td>
                    @if ($second)
                        <td class="tabular-nums">{{ $phase === WorkshopPhase::Assessment ? '–' : $show(Grading::points($assessing->get($student->id), $second)) }}</td>
                    @endif
                @endif
            </tr>
        @endforeach
    </x-table>
    @if ($graded && $second)
        <p class="text-sm text-muted">{{ __('In brackets: the grade for making that assessment.') }}</p>
    @endif
    <flux:pagination :paginator="$students" />
@endif
