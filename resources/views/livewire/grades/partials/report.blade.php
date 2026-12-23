{{--
    One person's grades. Needs $tree, $grades (by item id), $totals (GradeTree::totals), $staff,
    and $openIds: the activities to link to, or null for all.
--}}
@use('App\Grades\GradeBook')
@use('App\Grades\Scales')

<x-table :aria-label="__('Grades')">
    <x-slot:head>
        <th scope="col">{{ __('Grade item') }}</th>
        <th scope="col" class="whitespace-normal!">{{ __('Calculated weight') }}</th>
        <th scope="col" class="min-w-28">{{ __('Grade') }}</th>
        <th scope="col">{{ __('Range') }}</th>
        <th scope="col">{{ __('Percentage') }}</th>
        <th scope="col">{{ __('Feedback') }}</th>
        <th scope="col" class="whitespace-normal!">{{ __('Contribution to course total') }}</th>
    </x-slot:head>

    @foreach ($tree->rows() as ['kind' => $kind, 'node' => $node, 'depth' => $depth])
        {{-- A category with nothing to show stays out, so its name gives nothing away. --}}
        @continue($kind !== 'item' && ! $node->is($tree->root) && ! collect($tree->rows($node))->contains('kind', 'item'))
        @php($indent = 'padding-inline-start: '.(0.75 + min($depth, 6) * 1.25).'rem')

        @if ($kind === 'category')
            <tr wire:key="category-{{ $node->id }}">
                <th scope="rowgroup" colspan="7" style="{{ $indent }}" class="font-bold!">{{ $node->name }}</th>
            </tr>
        @elseif ($kind === 'total')
            @php($isRoot = $node->is($tree->root))
            @php($total = $totals['categories'][$isRoot ? 0 : $node->id] ?? null)
            <tr wire:key="total-{{ $node->id ?? 0 }}" class="font-bold">
                <th scope="row" style="{{ $indent }}" class="font-bold!">{{ $isRoot ? __('Course total') : __(':category total', ['category' => $node->name]) }}</th>
                <td></td>
                <td class="tabular-nums">
                    {{ Scales::total($course, $node, $total) }}
                    @if ($node->pass_points !== null && ($total['points'] ?? null) !== null)
                        <span class="block text-xs font-normal text-muted">{{ round($total['points'], 2) >= (float) $node->pass_points ? __('Passed') : __('Below the pass mark of :pass', ['pass' => (float) $node->pass_points]) }}</span>
                    @endif
                </td>
                <td class="whitespace-nowrap tabular-nums">{{ $total ? (float) round($total['min'], 2).'–'.(float) round($total['max'], 2) : '–' }}</td>
                <td class="whitespace-nowrap tabular-nums">{{ GradeBook::percent($total['percent'] ?? null) }}</td>
                <td></td>
                <td></td>
            </tr>
        @else
            @php($grade = $grades->get($node->id))
            @php($points = $grade?->points === null ? null : (float) $grade->points)
            @php($share = $totals['shares'][$node->id] ?? null)
            <tr wire:key="item-{{ $node->id }}" class="align-top">
                <th scope="row" style="{{ $indent }}" class="min-w-48">
                    <span class="flex items-center gap-2">
                        @if ($node->activity)
                            <x-activity-icon :type="$node->activity->type" :size="28" />
                        @endif
                        <span class="min-w-0">
                            @if ($node->activity_id && ($openIds === null || in_array($node->activity_id, $openIds, true)))
                                <a href="{{ route('activities.show', $node->activity_id) }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ $node->displayTitle() }}</a>
                            @else
                                {{ $node->displayTitle() }}
                            @endif
                            @if ($staff && (! $node->is_visible || $grade?->is_hidden))
                                <span class="text-sm text-muted">{{ __('(hidden)') }}</span>
                            @endif
                            @if ($node->activity?->due_at)
                                <span class="block text-xs text-muted">{{ __('Due:') }} <x-datetime :value="$node->activity->due_at" /></span>
                            @endif
                        </span>
                    </span>
                </th>
                <td class="whitespace-nowrap tabular-nums">{{ $share === null ? '–' : number_format($share, 2).'%' }}</td>
                <td class="tabular-nums">
                    @if ($points === null && $node->takesPoints())
                        <span class="text-muted">{{ __('Not marked yet') }}</span>
                    @else
                        {{ Scales::format($node, $points) }}
                        @if ($node->pass_points !== null && $points !== null)
                            <span class="block text-xs text-muted">{{ $points >= (float) $node->pass_points ? __('Passed') : __('Below the pass mark of :pass', ['pass' => (float) $node->pass_points]) }}</span>
                        @endif
                        @if ($grade?->excluded)
                            <span class="block text-xs text-muted">{{ __('Excluded from the total') }}</span>
                        @endif
                    @endif
                </td>
                <td class="whitespace-nowrap tabular-nums">
                    @if ($node->type === 'scale')
                        {{ $node->scale->words[0] }}–{{ last($node->scale->words) }}
                    @else
                        {{ $node->takesPoints() ? (float) $node->min_points.'–'.(float) $node->max_points : '–' }}
                    @endif
                </td>
                @php($part = $node->takesPoints() && $points !== null ? ($points - (float) $node->min_points) / ((float) $node->max_points - (float) $node->min_points) : null)
                <td class="whitespace-nowrap tabular-nums">{{ $part === null ? '–' : GradeBook::percent(100 * $part) }}</td>
                <td class="relative min-w-40">
                    @if ($grade?->feedback)
                        <x-markdown :text="$grade->feedback" />
                    @else
                        <span aria-hidden="true">–</span><span class="sr-only">{{ __('None') }}</span>
                    @endif
                </td>
                <td class="whitespace-nowrap tabular-nums">{{ $share === null || $part === null ? '–' : number_format($share * $part, 2).'%' }}</td>
            </tr>
        @endif
    @endforeach
</x-table>
