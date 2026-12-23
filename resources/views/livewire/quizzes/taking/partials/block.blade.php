{{--
    One question: facts on the left, the question on a tinted ground on the right.
    answer, number, words, show (marks only when allowed). flag: 'button' while answering, 'mark' to only show it.
--}}
@use('App\Quizzes\Taking\Progress')
@php
    $information = Progress::isInformation($answer);
    $marks = $answer->max_points > 0;
    $decimals = $quiz->markDecimals();
@endphp

@if (filled($answer->heading))
    <h2 class="pt-2 text-2xl/8 font-bold wrap-anywhere">{{ $answer->heading }}</h2>
@endif

<section id="question-{{ $answer->id }}" wire:key="question-{{ $answer->id }}" tabindex="-1" aria-labelledby="heading-{{ $answer->id }}" class="grid scroll-mt-32 gap-3 outline-none md:grid-cols-[9rem_minmax(0,1fr)]">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 self-start rounded-md border border-line bg-sunk p-3 text-sm md:flex-col">
        <h3 id="heading-{{ $answer->id }}" class="text-base font-bold">{{ $information ? __('Information') : __('Question :number', ['number' => $number]) }}</h3>
        @unless ($information)
            <p role="status">{{ $words }}</p>
            @if ($marks)
                <p>
                    @if (isset($points) && $show['marks'])
                        {{ __('Mark :points out of :max', ['points' => number_format((float) $points, $decimals), 'max' => number_format((float) $answer->max_points, $decimals)]) }}
                    @else
                        {{ __('Marked out of :max', ['max' => number_format((float) $answer->max_points, $decimals)]) }}
                    @endif
                </p>
            @endif
        @endunless
        @if ($flag === 'button')
            <button type="button" wire:click="flagQuestion({{ $answer->id }})" aria-pressed="{{ $answer->flagged ? 'true' : 'false' }}" class="inline-flex items-center gap-1 rounded-sm text-accent-content hover:underline">
                <flux:icon.flag :variant="$answer->flagged ? 'micro' : 'mini'" @class(['size-4', 'text-danger-strong' => $answer->flagged, 'opacity-60' => ! $answer->flagged]) aria-hidden="true" />
                {{ $answer->flagged ? __('Remove flag') : __('Flag question') }}
            </button>
        @elseif ($answer->flagged)
            <p class="inline-flex items-center gap-1"><flux:icon.flag variant="micro" class="size-4 text-danger-strong" aria-hidden="true" /> {{ __('Flagged') }}</p>
        @endif
        {{ $facts ?? '' }}
    </div>

    <div class="min-w-0 rounded-md border border-accent/20 bg-accent-soft p-4 text-ink">
        {{ $slot }}
    </div>
</section>
