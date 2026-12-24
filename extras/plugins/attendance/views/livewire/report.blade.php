@use('Addons\Attendance\Status')

@php
    // Made once: a big class has thousands of cells.
    $signs = collect(Status::cases())->mapWithKeys(fn (Status $status) => [$status->value => new Illuminate\Support\HtmlString(view('attendance::mark', ['status' => $status, 'short' => true])->render())]);
@endphp

<div>
    @include('livewire.activities.header', ['heading' => __('Report')])
    @include('livewire.groups.picker')

    @if ($students->isEmpty())
        <x-empty-state icon="users" :title="__('No students here')" />
    @elseif ($sessions->isEmpty())
        <x-empty-state icon="calendar-days" :title="__('Nothing to report yet')">{{ __('Sessions appear here as soon as they begin.') }}</x-empty-state>
    @else
        <div class="mb-4 flex flex-wrap items-center justify-between gap-4">
            <ul class="flex flex-wrap gap-2" aria-label="{{ __('What the signs mean') }}">
                @foreach (Status::cases() as $status)
                    <li>@include('attendance::mark', ['status' => $status])</li>
                @endforeach
            </ul>
            <div class="flex flex-wrap gap-2">
                <flux:button size="sm" icon="arrow-down-tray" wire:click="download('csv')">{{ __('Download as CSV') }}</flux:button>
                <flux:button size="sm" icon="arrow-down-tray" wire:click="download('xlsx')">{{ __('Download as Excel') }}</flux:button>
            </div>
        </div>

        <p class="mb-3 text-sm text-muted">{{ __('Sessions appear here as soon as they begin. Choose a date to open its register.') }}</p>
        <x-table :aria-label="__('Attendance of each student')">
            <x-slot:head>
                <th scope="col" class="sticky start-0 z-10">{{ __('Student') }}</th>
                <th scope="col">{{ __('Percentage') }}</th>
                @foreach ($sessions as $session)
                    <th scope="col">
                        <a href="{{ route('attendance.register', $session) }}" wire:navigate class="rounded-sm text-sm text-accent-content hover:underline"><x-datetime :value="$session->starts_at" /></a>
                        @if ($session->group)
                            <span class="block text-sm font-normal text-muted">{{ $session->group->name }}</span>
                        @endif
                    </th>
                @endforeach
            </x-slot:head>
            @foreach ($students as $student)
                <tr wire:key="student-{{ $student->id }}">
                    <th scope="row" class="sticky start-0 z-10 max-w-40 min-w-28 wrap-break-word sm:max-w-60 sm:min-w-44">{{ $student->name }}</th>
                    <td class="font-bold tabular-nums">{{ App\Grades\GradeBook::percent($percents[$student->id] ?? null) }}</td>
                    @foreach ($sessions as $session)
                        <td>{{ $signs[$marks[$student->id][$session->id] ?? ''] ?? '–' }}</td>
                    @endforeach
                </tr>
            @endforeach
        </x-table>
        @if ($students->hasPages())
            <flux:pagination :paginator="$students" class="mt-4" />
        @endif
    @endif
</div>
