{{-- One course as a card, or from 576px as a list or summary row. A phone always gets cards. --}}
@php
    $row = $layout !== 'card';
    $flag = $flags->get($course->id);
    $cover = $course->files->first();
    $hue = $course->id * 47 % 360;
    $url = route('courses.show', $course);
@endphp
<li wire:key="course-{{ $course->id }}" class="{{ $row ? 'max-sm:rounded-md max-sm:border max-sm:border-line sm:flex sm:items-center sm:gap-4 sm:py-3' : 'flex flex-col rounded-md border border-line' }} relative overflow-clip bg-surface">
    <a href="{{ $url }}" wire:navigate tabindex="-1" aria-hidden="true" class="block shrink-0 {{ $row ? 'max-sm:h-28 sm:size-20 sm:rounded-sm' : 'h-28' }} overflow-hidden">
        @if ($cover)
            <img src="{{ route('files.show', $cover) }}" alt="" loading="lazy" class="size-full object-cover">
        @else
            <span class="block size-full" style="background: repeating-linear-gradient({{ 30 + $course->id % 5 * 30 }}deg, hsl({{ $hue }} 45% 72%) 0 14px, hsl({{ $hue }} 45% 66%) 14px 28px)"></span>
        @endif
    </a>
    <div class="flex min-w-0 flex-1 flex-col gap-1 {{ $row ? 'max-sm:p-4' : 'p-4' }}">
        <p class="text-sm text-muted wrap-anywhere">{{ $course->category?->name }}</p>
        <h3 class="text-base font-bold wrap-anywhere">
            @if ($flag?->starred)
                <flux:icon.star variant="micro" class="inline text-accent-content" aria-hidden="true" /><span class="sr-only">{{ __('Starred') }}</span>
            @endif
            <a href="{{ $url }}" wire:navigate class="text-accent-content hover:underline">{{ $course->title }}</a>
        </h3>
        @if (! $course->is_published)
            <p><x-badge>{{ __('Hidden from students') }}</x-badge></p>
        @elseif (! $course->hasStarted())
            <p class="text-sm text-muted">{{ __('Starts') }} <x-datetime :value="$course->starts_at" /></p>
        @endif
        @if ($layout === 'summary' && filled($course->summary))
            <p class="line-clamp-2 text-sm wrap-anywhere max-sm:hidden">{{ Str::squish(html_entity_decode(strip_tags(\App\Support\Markdown::render($course->summary)))) }}</p>
        @endif
        <div class="mt-auto min-h-8 pt-2 {{ $row ? '' : 'pe-10' }}">
            @if ($progress->has($course->id))
                @php $percent = (int) round($progress[$course->id]); @endphp
                <div class="{{ $row ? 'max-sm:pe-10 sm:max-w-64' : '' }}">
                    <div class="strand" role="progressbar" aria-label="{{ __('Progress in :course', ['course' => $course->title]) }}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="{{ $percent }}"><div class="strand-done" style="width: {{ $percent }}%"></div></div>
                    <p class="mt-1 text-sm">{{ __(':percent% complete', ['percent' => $percent]) }}</p>
                </div>
            @endif
        </div>
    </div>
    <flux:dropdown position="bottom" align="end" class="{{ $row ? 'max-sm:absolute max-sm:end-2 max-sm:bottom-2' : 'absolute end-2 bottom-2' }}">
        <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :course', ['course' => $course->title])" />
        <flux:menu>
            <flux:menu.item icon="star" wire:click="star({{ $course->id }})">{{ $flag?->starred ? __('Unstar this course') : __('Star this course') }}</flux:menu.item>
            <flux:menu.item :icon="$flag?->hidden ? 'eye' : 'eye-slash'" wire:click="removeFromView({{ $course->id }})">{{ $flag?->hidden ? __('Restore to view') : __('Remove from view') }}</flux:menu.item>
        </flux:menu>
    </flux:dropdown>
</li>
