{{--
    "Quiz navigation": one button per question. Stays in view while the page scrolls; folds up on a phone.
    answers, numbers, show, attempt. current: page number or null. link(answer): url or null. click(answer): wire:click or null.
    Before and after are printed above and below the buttons.
--}}
@use('App\Quizzes\Taking\Progress')
@php $picture = $attempt->activity->quiz->show_user_picture; @endphp

<aside aria-label="{{ __('Quiz navigation') }}" class="sticky top-[calc(var(--topbar)+0.5rem)] z-10 self-start rounded-md border border-line bg-surface p-3 xl:order-last xl:max-h-[calc(100dvh-var(--topbar)-7rem)] xl:overflow-y-auto xl:p-4">
    {{ $before ?? '' }}

    <details open x-data x-init="matchMedia('(min-width: 80rem)').matches || $el.removeAttribute('open')" wire:ignore.self>
        <summary class="cursor-pointer"><h2 class="inline font-bold">{{ __('Quiz navigation') }}</h2></summary>

        <div class="mt-3 max-xl:max-h-[50dvh] max-xl:overflow-y-auto">
            @if ($picture !== 'none')
                <div class="mb-3 flex items-center gap-2">
                    <x-avatar :user="$attempt->user" :size="$picture === 'large' ? 100 : 35" />
                    <span class="min-w-0 wrap-anywhere">{{ $attempt->user->name }}</span>
                </div>
            @endif

            @foreach ($answers->chunkWhile(fn ($answer) => blank($answer->heading)) as $group)
                @if (filled($group->first()->heading))
                    <p class="mt-3 mb-1 text-sm font-semibold wrap-anywhere">{{ $group->first()->heading }}</p>
                @endif
                <ol class="mb-2 grid grid-cols-[repeat(auto-fill,2.25rem)] gap-1.5">
                    @foreach ($group as $answer)
                        @php
                            $state = Progress::state($answer, $show);
                            [$words, $icon, $colours] = Progress::describe($state, $attempt->status);
                            $here = $current !== null && $answer->page === $current;
                            $url = $link($answer);
                            $action = isset($click) ? $click($answer) : null;
                        @endphp
                        <li wire:key="nav-{{ $answer->id }}">
                            <{{ $url ? 'a' : 'span' }}
                                @if ($url) href="{{ $url }}" @endif
                                @if ($action) wire:click.prevent="{{ $action }}" x-on:click="history.replaceState(null, '', $el.hash)" @endif
                                @if ($here) aria-current="true" @endif
                                title="{{ $words }}"
                                @class([
                                    'relative flex h-10 w-9 flex-col items-center justify-center overflow-hidden rounded-sm border text-sm font-semibold text-ink no-underline',
                                    $colours,
                                    'border-line-strong' => ! str_contains($colours, 'border-'),
                                    'ring-2 ring-ink' => $here,
                                    'hover:bg-sunk-strong' => $url && $colours === '',
                                ])
                            >
                                @if ($answer->flagged)
                                    <span aria-hidden="true" class="absolute end-0 top-0 border-e-[0.7rem] border-b-[0.7rem] border-e-danger-strong border-b-transparent"></span>
                                @endif
                                <span class="sr-only">{{ $numbers[$answer->id] === 'i' ? '' : __('Question') }}</span>
                                <span @if ($numbers[$answer->id] === 'i') aria-hidden="true" @endif>{{ $numbers[$answer->id] }}</span>
                                @if ($icon)
                                    <flux:icon :name="$icon" variant="micro" class="size-3" aria-hidden="true" />
                                @endif
                                <span class="sr-only">{{ $words }}@if ($answer->flagged), {{ __('Flagged') }}@endif @if ($here), {{ __('this page') }}@endif</span>
                            </{{ $url ? 'a' : 'span' }}>
                        </li>
                    @endforeach
                </ol>
            @endforeach

            {{ $after ?? '' }}
        </div>
    </details>
</aside>
