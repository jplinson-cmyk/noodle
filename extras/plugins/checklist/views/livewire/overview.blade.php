<div>
    @include('livewire.activities.header', ['heading' => __('Students')])

    <div class="mb-4 flex flex-wrap items-end justify-between gap-x-4">
        <div>@include('livewire.groups.picker')</div>
        @if ($students->isNotEmpty() && ! $empty)
            <flux:dropdown class="mb-4">
                <flux:button icon="arrow-down-tray" icon:trailing="chevron-down">{{ __('Download') }}</flux:button>
                <flux:menu>
                    <flux:menu.item wire:click="download('xlsx')">{{ __('Microsoft Excel (.xlsx)') }}</flux:menu.item>
                    <flux:menu.item wire:click="download('csv')">{{ __('Comma separated values (.csv)') }}</flux:menu.item>
                </flux:menu>
            </flux:dropdown>
        @endif
    </div>

    @if ($empty)
        <x-empty-state icon="check-circle" :title="__('This list has no items yet')" />
    @elseif ($students->isEmpty())
        <x-empty-state icon="users" :title="__('No students here')" />
    @else
        <x-table :aria-label="__('Students')">
            <x-slot:head>
                <th scope="col">{{ __('Student') }}</th>
                <th scope="col">{{ __('Done') }}</th>
            </x-slot:head>
            @foreach ($students as $student)
                @php $now = $progress($student); @endphp
                <tr wire:key="student-{{ $student->id }}">
                    <th scope="row" class="w-1/2 wrap-anywhere">
                        <a href="{{ route('checklist.student', [$activity, $student]) }}" wire:navigate class="flex min-h-11 items-center text-accent-content hover:underline">{{ $student->name }}</a>
                    </th>
                    <td>
                        <span class="tabular-nums">{{ __(':done of :all', $now) }}</span>
                        <div class="strand mt-1 h-2!" aria-hidden="true"><div class="strand-done" style="width: {{ $now['all'] ? round(100 * $now['done'] / $now['all']) : 0 }}%"></div></div>
                        @if ($both)
                            <span class="mt-1 block text-sm text-muted">{{ __('Ticked by the student: :done of :all', $progress($student, 'by_student')) }}</span>
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>
        <flux:pagination :paginator="$students" class="mt-4" />
    @endif
</div>
