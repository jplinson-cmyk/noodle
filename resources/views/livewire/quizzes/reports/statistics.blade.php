@php
    $percent = fn (?float $value) => $value === null ? '–' : number_format($value, 2).'%';
    $plain = fn (?float $value) => $value === null ? '–' : number_format($value, 4);
    $rating = fn (?float $value) => match (true) {
        $value === null => null,
        $value >= 50 => [__('Very good'), 'success'],
        $value >= 30 => [__('Adequate'), 'success'],
        $value >= 20 => [__('Weak'), 'warning'],
        $value >= 5 => [__('Very weak'), 'warning'],
        default => [__('Check this question'), 'danger'],
    };
    $choices = ['highest' => __('Highest graded attempt'), 'all' => __('All attempts'), 'first' => __('First attempt'), 'last' => __('Last attempt')];
@endphp

<div class="space-y-6">
    <div>
        @include('livewire.quizzes.reports.header')

        <div class="flex flex-wrap items-end justify-between gap-3">
            <flux:select wire:model.live="from" :label="__('Calculate statistics from')" class="max-w-xs">
                @foreach ($choices as $value => $label)
                    <option value="{{ $value }}">{{ $label }}</option>
                @endforeach
            </flux:select>
            @if ($used > 0)
                <flux:dropdown align="end">
                    <flux:button icon="arrow-down-tray" icon:trailing="chevron-down">{{ __('Download') }}</flux:button>
                    <flux:menu>
                        @foreach (['csv', 'xlsx'] as $format)
                            <flux:menu.item wire:click="downloadTable('{{ $format }}')">{{ __(\App\People\Download::FORMATS[$format]) }}</flux:menu.item>
                        @endforeach
                    </flux:menu>
                </flux:dropdown>
            @endif
        </div>
    </div>

    @if ($used === 0)
        <x-empty-state icon="chart-bar" :title="__('No statistics yet')">{{ __('They appear when at least one attempt is finished and fully marked.') }}</x-empty-state>
    @else
        <section aria-labelledby="quiz-information">
            <h3 id="quiz-information" class="mb-3 text-xl font-bold">{{ __('Quiz information') }}</h3>
            <div class="overflow-x-auto rounded-md border border-line bg-surface">
                <table class="data-table">
                    <caption class="sr-only">{{ __('Quiz information') }}</caption>
                    <tbody>
                        @foreach ([
                            [__('Quiz name'), $activity->title],
                            [__('Number of graded first attempts'), $counts['first']],
                            [__('Total number of graded attempts'), $counts['all']],
                            [__('Average grade of first attempts'), $percent($averages['first'])],
                            [__('Average grade of all attempts'), $percent($averages['all'])],
                            [__('Average grade of last attempts'), $percent($averages['last'])],
                            [__('Average grade of highest graded attempts'), $percent($averages['highest'])],
                            [__('Median grade'), $percent($spread['median']), __('Half of the attempts chosen above scored less, half scored more.')],
                            [__('Standard deviation'), $percent($spread['deviation']), __('How far grades lie from the average. Between 12% and 18% is usual.')],
                            [__('Score distribution skewness'), $plain($spread['skewness']), __('Below 0: a long tail of low grades. Above 0: a long tail of high grades.')],
                            [__('Score distribution kurtosis'), $plain($spread['kurtosis']), __('Above 1 means the quiz does not tell average students apart well.')],
                            [__('Coefficient of internal consistency'), $percent($spread['consistency']), __('Whether the questions measure the same thing. Higher is better; above 75% is good.')],
                            [__('Error ratio'), $percent($spread['error_ratio']), __('How much of the spread in grades is chance. Lower is better.')],
                            [__('Standard error'), $percent($spread['standard_error']), __('How far a grade may be off by luck, up or down.')],
                        ] as $row)
                            <tr wire:key="fact-{{ $loop->index }}">
                                <th scope="row">{{ $row[0] }}</th>
                                <td class="{{ $loop->first ? 'break-words' : 'whitespace-nowrap' }}">{{ $row[1] }}</td>
                                <td class="text-sm text-muted">{{ $row[2] ?? '' }}</td>
                            </tr>
                        @endforeach
                    </tbody>
                </table>
            </div>
        </section>

        <section aria-labelledby="structure">
            <h3 id="structure" class="mb-3 text-xl font-bold">{{ __('Quiz structure analysis') }}</h3>
            <x-table :aria-label="__('Quiz structure analysis')">
                <x-slot:head>
                    <th scope="col"><abbr title="{{ __('Question number') }}" class="no-underline">{{ __('Q#') }}</abbr></th>
                    <th scope="col">{{ __('Question name') }}</th>
                    <th scope="col">{{ __('Attempts') }}</th>
                    @foreach ([
                        __('Facility index') => __('The average mark as a percentage. Higher means easier.'),
                        __('Standard deviation') => __('How much the marks for this question differ.'),
                        __('Random guess score') => __('What a blind guess earns on average.'),
                        __('Intended weight') => __('The share of the quiz marks you gave this question.'),
                        __('Effective weight') => __('The share this question really had in the differences between grades.'),
                        __('Discrimination index') => __('Whether students who do well in the rest of the quiz also do well here. Higher is better.'),
                        __('Discriminative efficiency') => __('The discrimination index compared with the best possible for a question this easy or hard.'),
                    ] as $label => $help)
                        <th scope="col"><span class="flex items-start gap-1">{{ $label }} <x-help :text="$help" :label="__('Help with :field', ['field' => $label])" /></span></th>
                    @endforeach
                </x-slot:head>
                @foreach ($rows as $row)
                    @php $grade = $rating($row['discrimination']); @endphp
                    <tr wire:key="question-{{ $row['number'] }}">
                        <td>{{ $row['number'] }}</td>
                        <th scope="row"><span class="block">{{ $row['name'] }}</span><span class="text-sm font-normal text-muted">{{ $row['type'] }}</span></th>
                        <td>{{ $row['attempts'] }}</td>
                        <td>{{ $percent($row['facility']) }}</td>
                        <td>{{ $percent($row['deviation']) }}</td>
                        <td>{{ $percent($row['guess']) }}</td>
                        <td>{{ $percent($row['intended']) }}</td>
                        <td>{{ $percent($row['effective']) }}</td>
                        <td>{{ $percent($row['discrimination']) }} @if ($grade)<x-badge :tone="$grade[1]">{{ $grade[0] }}</x-badge>@endif</td>
                        <td>{{ $percent($row['efficiency']) }}</td>
                    </tr>
                @endforeach
            </x-table>

            @include('livewire.quizzes.reports.bars', [
                'heading' => __('How easy each question was (facility index)'),
                'rows' => $rows->map(fn (array $row) => [__('Q. :number', ['number' => $row['number']]).' '.$row['name'], $row['facility'] === null ? '–' : number_format($row['facility'], 0).'%', $row['facility'] ?? 0]),
            ])
        </section>
    @endif
</div>
