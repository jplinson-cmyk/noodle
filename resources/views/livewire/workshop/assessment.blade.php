{{-- One filled-in assessment form to read. Expects $assessment with scores, and $workshop with criteria.levels. --}}
@use('App\Enums\WorkshopStrategy')
@php($scores = $assessment->scores->keyBy('workshop_criterion_id'))

<dl class="divide-y divide-line rounded-md border border-line">
    @foreach ($workshop->criteria as $criterion)
        @php($score = $scores->get($criterion->id))
        <div class="space-y-2 px-4 py-3">
            <dt class="font-semibold text-ink"><x-markdown :text="$criterion->description" /></dt>
            <dd class="space-y-2">
                @if ($score && $workshop->strategy === WorkshopStrategy::Accumulative)
                    <p>
                        {{ __('Grade: :points of :max', ['points' => (float) $score->points, 'max' => (float) $criterion->max_points]) }}
                        @if ($criterion->weight > 1)
                            <span class="text-muted">{{ __('(weight :weight)', ['weight' => $criterion->weight]) }}</span>
                        @endif
                    </p>
                @elseif ($score && $workshop->strategy === WorkshopStrategy::Errors)
                    <p>{{ $score->points > 0 ? ($criterion->yes_label ?? __('Yes')) : ($criterion->no_label ?? __('No')) }}</p>
                @elseif ($score && $workshop->strategy === WorkshopStrategy::Rubric)
                    <p>{{ $criterion->levels->find($score->workshop_level_id)?->definition }} <span class="text-muted">({{ trans_choice('{1}:points point|[0,*]:points points', (float) $score->points, ['points' => (float) $score->points]) }})</span></p>
                @endif
                @if (filled($score?->comment))
                    <x-markdown :text="$score->comment" class="wrap-anywhere" />
                @endif
            </dd>
        </div>
    @endforeach
    @if (filled($assessment->feedback))
        <div class="space-y-2 px-4 py-3">
            <dt class="font-semibold text-ink">{{ __('Overall feedback') }}</dt>
            <dd><x-markdown :text="$assessment->feedback" class="wrap-anywhere" /></dd>
        </div>
    @endif
</dl>
