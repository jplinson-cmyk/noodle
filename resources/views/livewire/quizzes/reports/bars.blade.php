{{-- A small bar chart. heading, and rows: [label, value in words, length in percent]. The words say everything the bars do. --}}
<section class="mt-6 max-w-2xl rounded-md border border-line bg-surface p-4" aria-label="{{ $heading }}">
    <h3 class="mb-3 text-lg font-bold">{{ $heading }}</h3>
    <ul class="space-y-2">
        @foreach ($rows as [$label, $value, $length])
            <li>
                <div class="flex justify-between gap-4 text-sm">
                    <span class="min-w-0 wrap-anywhere">{{ $label }}</span>
                    <span class="shrink-0 tabular-nums">{{ $value }}</span>
                </div>
                <div class="mt-1 h-3 overflow-hidden rounded-sm bg-sunk-strong" aria-hidden="true">
                    <div class="h-full bg-accent" style="width: {{ round(max(0, min(100, $length)), 1) }}%"></div>
                </div>
            </li>
        @endforeach
    </ul>
</section>
