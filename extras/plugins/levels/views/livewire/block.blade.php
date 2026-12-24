<x-block :title="__('Points and levels')">
    @if ($courses->isEmpty())
        <p class="text-muted">{{ __('None of your courses gives points.') }}</p>
    @else
        <ul class="flex flex-col gap-4">
            @foreach ($courses as $course)
                @php $standing = $standings[$course->id]; @endphp
                <li>
                    <div class="mb-1 flex items-baseline justify-between gap-3">
                        <a href="{{ route('levels.course', $course) }}" wire:navigate class="min-w-0 wrap-anywhere text-accent-content hover:underline">{{ $course->title }}</a>
                        <span class="shrink-0 font-semibold">{{ __('Level :level', ['level' => $standing['level']]) }}</span>
                    </div>
                    @include('levels::standing')
                </li>
            @endforeach
        </ul>
    @endif
</x-block>
