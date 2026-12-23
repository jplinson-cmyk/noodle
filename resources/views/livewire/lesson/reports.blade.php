@php
    $percent = fn ($value) => $value === null ? '-' : App\Grades\GradeBook::percent((float) $value);
    $span = fn ($seconds) => $seconds === null ? '-' : Carbon\CarbonInterval::seconds((int) $seconds)->cascade()->forHumans(short: true, parts: 2);
@endphp

<div>
    @include('livewire.activities.header', ['heading' => __('Reports')])

    <div class="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div role="group" aria-label="{{ __('Report') }}" class="flex gap-1">
            @foreach (['attempts' => __('Overview'), 'questions' => __('Questions in detail')] as $key => $name)
                <button type="button" @class(['pill', 'is-current' => $byPage === ($key === 'questions')]) wire:click="$set('report', '{{ $key }}')" aria-pressed="{{ $byPage === ($key === 'questions') ? 'true' : 'false' }}" @if ($byPage === ($key === 'questions')) aria-current="true" @endif>{{ $name }}</button>
            @endforeach
        </div>
        @if ($groups->isNotEmpty())
            <flux:select wire:model.live="group" :label="__('Group')" class="max-w-xs">
                <option value="">{{ __('Everyone') }}</option>
                @foreach ($groups as $choice)
                    <option value="{{ $choice->id }}">{{ $choice->name }}</option>
                @endforeach
            </flux:select>
        @endif
        <flux:button icon="arrow-down-tray" wire:click="download">{{ __('Export to CSV') }}</flux:button>
    </div>

    <dl class="mb-6 flex flex-wrap gap-x-10 gap-y-3">
        @foreach ([
            __('Finished attempts') => $summary['count'],
            __('Average score') => $percent($summary['average']),
            __('Highest score') => $percent($summary['highest']),
            __('Lowest score') => $percent($summary['lowest']),
            __('Average time') => $span($summary['time']),
            __('Longest time') => $span($summary['longest']),
            __('Shortest time') => $span($summary['shortest']),
        ] as $name => $value)
            <div><dt class="text-sm text-muted">{{ $name }}</dt><dd class="text-xl/6 font-bold">{{ $value }}</dd></div>
        @endforeach
    </dl>

    @if ($byPage)
        @if ($questions->isEmpty())
            <x-empty-state icon="map" :title="__('This lesson has no questions')" />
        @endif
        <div class="space-y-4">
            @foreach ($questions as $question)
                <x-card wire:key="question-{{ $question['page']->id }}">
                    <h3 class="text-xl/6 font-bold wrap-anywhere">{{ $question['page']->title }}</h3>
                    <p class="mt-1 text-sm text-muted">
                        {{ trans_choice(':count try|:count tries', $question['tries']) }}{{ $question['tries'] && $question['page']->type !== 'essay' ? ', '.__(':percent right', ['percent' => $percent(100 * $question['right'] / $question['tries'])]) : '' }}
                    </p>
                    @if ($question['answers']->isNotEmpty())
                        <ul class="mt-3 space-y-1">
                            @foreach ($question['answers'] as $text => $count)
                                <li class="flex justify-between gap-4"><span class="min-w-0 wrap-anywhere">{{ $text }}</span><span class="shrink-0 tabular-nums">{{ $count }}</span></li>
                            @endforeach
                        </ul>
                    @endif
                </x-card>
            @endforeach
        </div>
    @elseif ($students->isEmpty())
        <x-empty-state icon="users" :title="__('No students here')" />
    @else
        <x-table :aria-label="__('Attempts')">
            <x-slot:head>
                <th scope="col">{{ __('Student') }}</th>
                <th scope="col">{{ __('Attempts') }}</th>
            </x-slot:head>
            @foreach ($students as $student)
                <tr wire:key="student-{{ $student->id }}">
                    <th scope="row">{{ $student->name }}</th>
                    <td>
                        @forelse ($attempts->get($student->id, []) as $attempt)
                            <div class="flex flex-wrap items-center gap-x-3 gap-y-1" wire:key="attempt-{{ $attempt->id }}">
                                <a href="{{ route('lesson.attempt', [$activity, $attempt->id]) }}" wire:navigate class="text-accent-content hover:underline">
                                    <span class="sr-only">{{ __('Attempt by :name:', ['name' => $student->name]) }}</span>
                                    {{ ! $attempt->finished_at ? __('Not finished') : ($attempt->percent === null ? __('No score yet') : $percent($attempt->percent)) }}
                                </a>
                                <x-datetime :value="$attempt->started_at" />
                                @if ($attempt->finished_at)
                                    <span class="text-muted">{{ $span($attempt->started_at->diffInSeconds($attempt->finished_at)) }}</span>
                                @endif
                                @can('update', $activity)
                                    <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $attempt->id }})" wire:confirm="{{ __('Delete this attempt with its answers? You cannot get it back.') }}" :aria-label="__('Delete the attempt by :name', ['name' => $student->name])" />
                                @endcan
                            </div>
                        @empty
                            <span class="text-muted">-</span>
                        @endforelse
                    </td>
                </tr>
            @endforeach
        </x-table>
        <flux:pagination :paginator="$students" class="mt-4" />
    @endif
</div>
