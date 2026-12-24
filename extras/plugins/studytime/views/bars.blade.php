{{-- Bars with the time beside them. $rows: label and minutes. $long puts each bar under its label, for titles of courses. --}}
@php $most = max(1, $rows->max('minutes')); @endphp

<ul class="grid grid-cols-[auto_minmax(2rem,1fr)_auto] gap-x-3 gap-y-3">
    @foreach ($rows as $row)
        <li @class(['col-span-full grid items-center gap-y-1', 'grid-cols-subgrid' => ! $long, 'grid-cols-[minmax(0,1fr)_auto] gap-x-3' => $long])>
            <span class="wrap-anywhere">{{ $row['label'] }}</span>
            <div aria-hidden="true" @class(['strand', 'order-last col-span-full' => $long])><div class="strand-done" style="width: {{ round(100 * $row['minutes'] / $most, 1) }}%"></div></div>
            <span class="text-end whitespace-nowrap tabular-nums">{{ Addons\Studytime\StudyTime::words($row['minutes']) }}</span>
        </li>
    @endforeach
</ul>
