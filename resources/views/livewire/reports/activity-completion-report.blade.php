<div class="space-y-4">
    @include('livewire.reports.header')

    @if (! $course->tracksCompletion())
        <x-empty-state icon="check-circle" :title="__('Completion tracking is off in this course')">
            @can('update', $course)
                <x-slot:actions><flux:button :href="route('courses.edit', $course)" wire:navigate>{{ __('Open the course settings') }}</flux:button></x-slot:actions>
            @endcan
        </x-empty-state>
    @else
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            @include('livewire.reports.group-menu')
            <flux:select wire:model.live="section" :label="__('Section')">
                <option value="">{{ __('All sections') }}</option>
                @foreach ($sections as $option)
                    <option value="{{ $option->id }}">{{ $option->title }}</option>
                @endforeach
            </flux:select>
        </div>

        <x-initials-bar :label="__('First name')" wire:model.live="first" />
        <x-initials-bar :label="__('Last name')" wire:model.live="last" />

        @if ($activities->isEmpty())
            <x-empty-state icon="check-circle" :title="__('No activities have completion conditions')">{{ __('Set them in the settings of an activity, under Completion conditions.') }}</x-empty-state>
        @elseif ($students->isEmpty())
            <x-empty-state icon="users" :title="__('No students found')" />
        @else
            <p class="text-sm text-muted">{{ __('Select a box to mark someone complete or incomplete yourself. A red border means a member of staff did that.') }}</p>

            <x-table :aria-label="__('Activity completion')">
                <x-slot:head>
                    <th scope="col" class="sticky start-0 z-10 bg-surface">{{ __('Name') }}</th>
                    @foreach ($activities as $activity)
                        <th scope="col" class="min-w-24 align-bottom">
                            <a href="{{ route('activities.show', $activity) }}" wire:navigate class="flex flex-col items-center gap-1 text-center text-sm text-accent-content hover:underline">
                                <x-activity-icon :type="$activity->type" size="24" />
                                <span class="line-clamp-3 wrap-anywhere">{{ $activity->title }}</span>
                            </a>
                        </th>
                    @endforeach
                </x-slot:head>
                @foreach ($students as $student)
                    <tr wire:key="student-{{ $student->user_id }}">
                        <th scope="row" class="sticky start-0 z-10 bg-surface">{{ $student->user->name }}</th>
                        @foreach ($activities as $activity)
                            @php
                                $row = $done[$student->user_id][$activity->id] ?? null;
                                $fail = ! $row && isset($failed[$student->user_id][$activity->id]);
                                $state = match (true) {
                                    $row !== null => ($row->completed_at ? __('Done on :date', ['date' => App\Support\LocalTime::display($row->completed_at)]) : __('Done')).($row->set_by ? ' '.__('(set by staff)') : ''),
                                    $fail => __('Did not pass'),
                                    default => __('Not done'),
                                };
                            @endphp
                            <td class="text-center">
                                <button
                                    type="button"
                                    wire:click="override({{ $activity->id }}, {{ $student->user_id }})"
                                    title="{{ $state }}. {{ $row ? __('Mark incomplete') : __('Mark complete') }}"
                                    aria-label="{{ $student->user->name }}, {{ $activity->title }}: {{ $state }}. {{ $row ? __('Mark incomplete') : __('Mark complete') }}"
                                    @class([
                                        'inline-flex size-8 items-center justify-center rounded-sm border-2',
                                        'border-danger' => $row?->set_by,
                                        'border-line-strong' => ! $row?->set_by,
                                        'border-dashed' => $activity->completion_rule !== App\Enums\CompletionRule::Manual,
                                        'text-success' => $row,
                                        'text-danger' => $fail,
                                    ])
                                >
                                    @if ($row)
                                        <flux:icon.check variant="mini" aria-hidden="true" />
                                    @elseif ($fail)
                                        <flux:icon.x-mark variant="mini" aria-hidden="true" />
                                    @endif
                                </button>
                            </td>
                        @endforeach
                    </tr>
                @endforeach
            </x-table>

            <flux:pagination :paginator="$students" />

            <div class="flex flex-wrap gap-2">
                <flux:button size="sm" icon="arrow-down-tray" wire:click="download('csv')">{{ __('Download as CSV') }}</flux:button>
                <flux:button size="sm" icon="arrow-down-tray" wire:click="download('xlsx')">{{ __('Download as Excel') }}</flux:button>
            </div>
        @endif
    @endif
</div>
