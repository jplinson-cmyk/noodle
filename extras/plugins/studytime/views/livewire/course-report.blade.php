<div class="space-y-4">
    @include('livewire.reports.header')

    <p>@include('studytime::note') {{ __('It does not show how well somebody works, so do not use it for marks.') }}</p>

    @if ($groups->isNotEmpty())
        <div class="max-w-xs">@include('livewire.reports.group-menu')</div>
    @endif

    @if ($students->isEmpty())
        <x-empty-state icon="users" :title="__('No students found')" />
    @else
        <x-table :aria-label="$title">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Last four weeks') }}</th>
                <th scope="col">{{ __('In total') }}</th>
            </x-slot:head>
            @foreach ($students as $student)
                @php $time = $minutes[$student->user_id] ?? null; @endphp
                <tr wire:key="student-{{ $student->user_id }}">
                    <th scope="row" class="min-w-28 wrap-break-word">{{ $student->user->name }}</th>
                    <td class="whitespace-nowrap tabular-nums">{{ Addons\Studytime\StudyTime::words($time->lately ?? 0) }}</td>
                    <td class="whitespace-nowrap tabular-nums">{{ Addons\Studytime\StudyTime::words($time->total ?? 0) }}</td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$students" />

        <div class="flex flex-wrap gap-2">
            <flux:button size="sm" icon="arrow-down-tray" wire:click="download('csv')">{{ __('Download as CSV') }}</flux:button>
            <flux:button size="sm" icon="arrow-down-tray" wire:click="download('xlsx')">{{ __('Download as Excel') }}</flux:button>
        </div>
    @endif

    @include('studytime::about')
</div>
