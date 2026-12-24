<div>
    @include('livewire.activities.header', ['heading' => __('Scores')])

    <div class="mb-4 flex flex-wrap items-end justify-between gap-x-4">
        <div>@include('livewire.groups.picker', ['activity' => $activity])</div>
        @if ($students->isNotEmpty())
            <flux:button class="mb-4" icon="arrow-down-tray" wire:click="download">{{ __('Export to CSV') }}</flux:button>
        @endif
    </div>

    @if ($students->isEmpty())
        <x-empty-state icon="users" :title="__('No students here')" />
    @else
        <x-table :aria-label="__('Scores')">
            <x-slot:head>
                <th scope="col">{{ __('Student') }}</th>
                <th scope="col">{{ __('Finished games') }}</th>
                <th scope="col">{{ __('Best score') }}</th>
                <th scope="col">{{ __('Last game') }}</th>
            </x-slot:head>
            @foreach ($students as $student)
                @php $score = $scores->get($student->id); @endphp
                <tr wire:key="student-{{ $student->id }}">
                    <th scope="row" class="wrap-anywhere">{{ $student->name }}</th>
                    <td class="tabular-nums">{{ $score->games ?? 0 }}</td>
                    <td class="tabular-nums">{{ $score ? App\Grades\GradeBook::percent((float) $score->best) : '-' }}</td>
                    <td>@if ($score)<x-datetime :value="$score->last" />@else - @endif</td>
                </tr>
            @endforeach
        </x-table>
        <flux:pagination :paginator="$students" class="mt-4" />
    @endif
</div>
