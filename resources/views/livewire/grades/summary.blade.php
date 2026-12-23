@use('App\Grades\GradeBook')
@use('App\Grades\Scales')

<div class="space-y-4">
    @include('livewire.grades.partials.header')
    @include('livewire.grades.partials.menu')
    @include('livewire.grades.partials.group')

    @if ($items->isEmpty())
        <x-empty-state icon="chart-bar" :title="__('Nothing to grade yet')" />
    @else
        <x-table :aria-label="__('Grade summary')">
            <x-slot:head>
                <th scope="col">{{ __('Grade item') }}</th>
                <th scope="col">{{ __('Average') }}</th>
                <th scope="col">{{ __('Lowest') }}</th>
                <th scope="col">{{ __('Highest') }}</th>
                <th scope="col">{{ __('Number of grades') }}</th>
            </x-slot:head>
            @foreach ($items as $item)
                @php($line = $numbers->get($item->id))
                <tr wire:key="item-{{ $item->id }}">
                    <th scope="row">
                        <span class="flex items-center gap-2">
                            @if ($item->activity)
                                <x-activity-icon :type="$item->activity->type" :size="28" />
                            @endif
                            <a href="{{ route('grades.single', [$course, 'item' => $item->id]) }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ $item->displayTitle() }}</a>
                        </span>
                    </th>
                    <td class="tabular-nums">{{ match (true) {
                        ! $line => '–',
                        $item->type === 'scale' => number_format((float) $line->average, 2),
                        default => Scales::format($item, (float) $line->average),
                    } }}</td>
                    <td class="tabular-nums">{{ Scales::format($item, $line ? (float) $line->lowest : null) }}</td>
                    <td class="tabular-nums">{{ Scales::format($item, $line ? (float) $line->highest : null) }}</td>
                    <td class="tabular-nums">{{ $line->marks ?? 0 }}</td>
                </tr>
            @endforeach
            <tr class="font-bold">
                <th scope="row" class="font-bold!">{{ __('Course total') }}</th>
                <td class="tabular-nums">{{ GradeBook::percent($total['percent'] ?? null) }}</td>
                <td class="tabular-nums">{{ GradeBook::percent($total['lowest'] ?? null) }}</td>
                <td class="tabular-nums">{{ GradeBook::percent($total['highest'] ?? null) }}</td>
                <td class="tabular-nums">{{ $total['marks'] ?? 0 }}</td>
            </tr>
        </x-table>
    @endif
</div>
