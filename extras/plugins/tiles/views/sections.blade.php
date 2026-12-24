{{--
    The sections of a course as tiles. The course page includes this in place of its list, with $sections, $course, $user, $staff, $learner and $completed.
    What a tile says is worked out as in livewire/content/course-section.
--}}
@php $tiles = Addons\Tiles\Models\Tile::of($sections); @endphp

<div class="@container">
    <ul class="grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3">
        @foreach ($sections as $section)
            @php
                $access = App\Availability\Availability::check($section, $user);
                $current = $section->isCurrent();
                $inside = $section->activities->flatMap(fn ($activity) => [$activity, ...($activity->subsection->activities ?? [])]);
                $tracked = $learner && $course->tracksCompletion() ? $inside->filter(fn ($activity) => $activity->completion_rule !== App\Enums\CompletionRule::None) : collect();
                $done = $tracked->whereIn('id', $completed)->count();
            @endphp
            <li
                id="section-{{ $section->id }}"
                wire:key="section-{{ $section->id }}"
                @class([
                    'card relative flex flex-col gap-3 rounded-2xl border border-line p-4 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-content',
                    'border-s-4 border-s-accent' => $current,
                    'bg-surface' => $section->is_visible,
                    'bg-sunk' => ! $section->is_visible,
                    'hover:border-accent' => $access->open,
                ])
            >
                <div class="flex items-center gap-3">
                    @include('tiles::icon', ['tile' => $tiles[$section->id]])
                    <h2 class="min-w-0 flex-1 text-lg/6 font-bold wrap-anywhere">
                        @if ($access->open)
                            {{-- The link covers the whole tile. --}}
                            <a href="{{ route('courses.show', [$course, 'section' => $section->id]) }}" wire:navigate class="rounded-sm after:absolute after:inset-0 after:rounded-2xl hover:underline">{{ $section->title }}</a>
                        @else
                            {{ $section->title }}
                        @endif
                    </h2>
                </div>

                @if ($current || ($staff && ! $section->is_visible))
                    <div class="flex flex-wrap gap-2">
                        @if ($current)
                            <x-badge tone="info">{{ $course->format === 'weekly' ? __('This week') : __('Highlighted') }}</x-badge>
                        @endif
                        @if ($staff && ! $section->is_visible)
                            <x-badge><flux:icon.eye-slash variant="micro" aria-hidden="true" />{{ __('Hidden from students') }}</x-badge>
                        @endif
                    </div>
                @endif

                @include('livewire.content.locked', ['reasons' => $access->reasons, 'locked' => ! $access->open])

                @if ($access->open)
                    <div class="mt-auto text-sm text-muted">
                        <p>{{ trans_choice(':count activity|:count activities', $inside->count()) }}</p>
                        @if ($tracked->isNotEmpty())
                            <x-progress class="mt-2" :value="100 * $done / $tracked->count()" :label="__(':done of :all done', ['done' => $done, 'all' => $tracked->count()])" />
                        @endif
                    </div>
                @endif
            </li>
        @endforeach
    </ul>
</div>
