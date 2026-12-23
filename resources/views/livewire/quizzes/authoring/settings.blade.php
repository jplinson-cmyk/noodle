@use('App\Enums\GradingMethod')
@use('App\Enums\QuestionBehaviour')
@use('App\Quizzes\ReviewOptions')
@php
    $units = ['minutes' => __('minutes'), 'hours' => __('hours'), 'days' => __('days')];
    $columns = [
        'during' => __('During the attempt'),
        'immediately' => __('Immediately after the attempt'),
        'open' => __('Later, while the quiz is still open'),
        'closed' => __('After the quiz is closed'),
    ];
    $rows = [
        'attempt' => [__('The attempt'), __('The questions and the student\'s own answers.')],
        'correct' => [__('Whether correct'), __('Which answers are right, partly right or wrong.')],
        'marks' => [__('Marks'), __('Marks for each question and the grade.')],
        'specific' => [__('Specific feedback'), __('The feedback that belongs to the answer the student gave.')],
        'general' => [__('General feedback'), __('The feedback everyone gets for a question.')],
        'answer' => [__('Right answer'), __('The right answer to each question.')],
        'overall' => [__('Overall feedback'), __('The message for the grade as a whole.')],
    ];
    $most = max(10, (int) ($settings['max_attempts'] ?? 0));
@endphp

<x-form-section :title="__('Timing')" open>
    @include('livewire.content.date-fields')

    @include('livewire.quizzes.authoring.partials.duration', ['field' => 'time_limit', 'label' => __('Time limit'), 'help' => __('Leave blank for no limit. The timer starts with the attempt and cannot be paused.')])

    <flux:select wire:model="settings.time_expiry_action" :label="__('When time expires')">
        <option value="submit">{{ __('Open attempts are submitted automatically') }}</option>
        <option value="grace">{{ __('There is a grace period to submit, but no more answers can be given') }}</option>
        <option value="abandon">{{ __('Attempts must be submitted before time expires, or they are not counted') }}</option>
    </flux:select>

    <div x-show="$wire.settings.time_expiry_action === 'grace'" x-cloak>
        @include('livewire.quizzes.authoring.partials.duration', ['field' => 'grace', 'label' => __('Grace period to submit'), 'help' => __('How long after the time is up a student can still press submit.')])
    </div>
</x-form-section>

<x-form-section :title="__('Grade')">
    <flux:input wire:model="settings.max_points" type="number" min="0.01" step="0.01" :label="__('Maximum grade')" :description="__('Marks for the questions are scaled to this.')" required />
    <flux:input wire:model="settings.pass_points" type="number" min="0" step="0.01" :label="__('Grade to pass')" />

    <flux:select wire:model="settings.max_attempts" :label="__('Attempts allowed')">
        <option value="">{{ __('Unlimited') }}</option>
        @for ($i = 1; $i <= $most; $i++)
            <option value="{{ $i }}">{{ $i }}</option>
        @endfor
    </flux:select>

    <div x-show="$wire.settings.max_attempts != 1" x-cloak>
        <flux:select wire:model="settings.grading_method" :label="__('Grading method')">
            @foreach (GradingMethod::cases() as $method)
                <option value="{{ $method->value }}">{{ $method->label() }}</option>
            @endforeach
        </flux:select>
    </div>
</x-form-section>

<x-form-section :title="__('Layout')">
    <flux:select wire:model="settings.questions_per_page" :label="__('New page')" :description="__('Used when you add questions. To change pages that exist, use Repaginate on the Questions page.')">
        <option value="1">{{ __('Every question') }}</option>
        @foreach (array_unique([...range(2, 10), ...((int) $settings['questions_per_page'] > 10 ? [(int) $settings['questions_per_page']] : [])]) as $count)
            <option value="{{ $count }}">{{ __('Every :count questions', ['count' => $count]) }}</option>
        @endforeach
        <option value="0">{{ __('Never, all questions on one page') }}</option>
    </flux:select>

    <flux:select wire:model="settings.navigation" :label="__('Navigation method')" :description="__('With sequential, students go through the pages in order and cannot go back.')">
        <option value="free">{{ __('Free') }}</option>
        <option value="sequential">{{ __('Sequential') }}</option>
    </flux:select>
</x-form-section>

<x-form-section :title="__('Question behaviour')">
    <flux:select wire:model.boolean="settings.shuffle_within" :label="__('Shuffle within questions')" :description="__('Mixes the choices of questions that allow it. To mix the questions themselves, tick Shuffle on the Questions page.')">
        <option value="false">{{ __('No') }}</option>
        <option value="true">{{ __('Yes') }}</option>
    </flux:select>

    {{-- Check is no use when it shows nothing, so a first choice with Check ticks "During the attempt". The teacher can untick it. --}}
    <flux:select wire:model="settings.behaviour" :label="__('How questions behave')" aria-describedby="behaviour-summary"
        x-on:change="if ($event.target.value !== 'deferred' && ! Object.values($wire.settings.review.during).includes(true)) ['attempt', 'correct', 'marks', 'specific', 'general', 'answer'].forEach((what) => $wire.settings.review.during[what] = true)">
        @foreach (QuestionBehaviour::cases() as $behaviour)
            <option value="{{ $behaviour->value }}">{{ $behaviour->label() }}</option>
        @endforeach
    </flux:select>
    <p id="behaviour-summary" class="text-sm text-muted" x-text="@js(collect(QuestionBehaviour::cases())->mapWithKeys(fn ($behaviour) => [$behaviour->value => $behaviour->summary()]))[$wire.settings.behaviour]"></p>

    <div x-show="$wire.settings.max_attempts != 1" x-cloak>
        <flux:select wire:model.boolean="settings.builds_on_last" :label="__('Each attempt builds on the last')" :description="__('A new attempt starts with the answers of the one before.')">
            <option value="false">{{ __('No') }}</option>
            <option value="true">{{ __('Yes') }}</option>
        </flux:select>
    </div>
</x-form-section>

<x-form-section :title="__('Review options')">
    <div data-stacked class="relative overflow-x-auto" tabindex="0" role="region" aria-label="{{ __('Review options') }}">
        <table class="w-full min-w-2xl text-sm">
            <caption class="pb-3 text-left text-muted">{{ __('What students can see of their attempt, and when. Staff always see everything.') }}</caption>
            <thead>
                <tr class="border-b border-line align-bottom">
                    <th scope="col" class="sticky left-0 z-1 bg-surface py-2 pe-3 text-left"><span class="sr-only">{{ __('Part of the attempt') }}</span></th>
                    @foreach ($columns as $when => $heading)
                        <th scope="col" class="px-3 py-2 text-left font-semibold">
                            {{ $heading }}
                            @if ($when === 'immediately')
                                <x-help :text="__('In the first 2 minutes after submitting.')" />
                            @endif
                        </th>
                    @endforeach
                </tr>
            </thead>
            <tbody>
                @foreach ($rows as $what => [$name, $meaning])
                    <tr class="border-b border-line">
                        <th scope="row" class="sticky left-0 z-1 bg-surface py-2 pe-3 text-left font-normal">
                            <span class="flex items-center gap-1">{{ $name }} <x-help :text="$meaning" :label="__('Help with :field', ['field' => $name])" /></span>
                        </th>
                        @foreach ($columns as $when => $heading)
                            @php
                                $off = array_filter([
                                    $when === 'during' ? "\$wire.settings.behaviour === 'deferred'" : null,
                                    $when === 'closed' ? '! $wire.closes_at' : null,
                                    in_array($what, ['correct', 'specific', 'general', 'answer'], true) ? "! \$wire.settings.review.{$when}.attempt" : null,
                                ]);
                            @endphp
                            <td class="px-3 py-2">
                                <input
                                    type="checkbox"
                                    class="size-4 accent-accent disabled:opacity-40"
                                    wire:model="settings.review.{{ $when }}.{{ $what }}"
                                    aria-label="{{ $name }}, {{ $heading }}"
                                    @if ($off) x-bind:disabled="{{ implode(' || ', $off) }}" @endif
                                    @if ($what === 'attempt') x-on:change="if (! $event.target.checked) ['correct', 'specific', 'general', 'answer'].forEach((what) => $wire.settings.review.{{ $when }}[what] = false)" @endif
                                >
                            </td>
                        @endforeach
                    </tr>
                @endforeach
            </tbody>
        </table>
    </div>
    <p class="text-sm text-muted" x-show="! $wire.closes_at">{{ __('The last column needs a closing date.') }}</p>
    <flux:error name="settings.review" />
</x-form-section>

<x-form-section :title="__('Appearance')">
    <flux:select wire:model="settings.show_user_picture" :label="__('Show the student\'s picture')" :description="__('Shows the name and picture during the attempt and in the review, so an invigilator can check who is there.')">
        <option value="none">{{ __('No picture') }}</option>
        <option value="small">{{ __('Small picture') }}</option>
        <option value="large">{{ __('Large picture') }}</option>
    </flux:select>

    <flux:select wire:model="settings.decimals_grade" :label="__('Decimal places in grades')">
        @for ($i = 0; $i <= 5; $i++)
            <option value="{{ $i }}">{{ $i }}</option>
        @endfor
    </flux:select>

    <flux:select wire:model="settings.decimals_marks" :label="__('Decimal places in marks for questions')">
        <option value="">{{ __('Same as for grades') }}</option>
        @for ($i = 0; $i <= 5; $i++)
            <option value="{{ $i }}">{{ $i }}</option>
        @endfor
    </flux:select>
</x-form-section>

<x-form-section :title="__('Extra restrictions on attempts')">
    <flux:input wire:model="settings.password" type="password" viewable autocomplete="new-password" maxlength="72" :label="__('Require password')"
        :description="($settings['has_password'] ?? false) ? __('A password is set. Leave this blank to keep it.') : __('Students must type it to start an attempt.')" />
    @if ($settings['has_password'] ?? false)
        <flux:checkbox wire:model="settings.remove_password" :label="__('Remove the password')" />
    @endif

    @include('livewire.quizzes.authoring.partials.duration', ['field' => 'delay_first', 'label' => __('Wait between the first and second attempt'), 'help' => __('Leave blank for no wait.')])
    @include('livewire.quizzes.authoring.partials.duration', ['field' => 'delay_later', 'label' => __('Wait between later attempts'), 'help' => __('Leave blank for no wait.')])
</x-form-section>

<x-form-section :title="__('Overall feedback')">
    <p class="text-sm text-muted">{{ __('A message for each range of grades. Write a boundary as a percentage, such as 50%, or as a grade, such as 5. Empty rows at the end are ignored.') }}</p>

    <p class="font-medium">{{ __('Grade boundary') }}: 100%</p>
    @for ($row = 0; $row < (int) $settings['band_rows']; $row++)
        <flux:textarea wire:key="band-text-{{ $row }}" wire:model="settings.band_texts.{{ $row }}" rows="2" :label="__('Feedback :number', ['number' => $row + 1])" />
        @if ($row < (int) $settings['band_rows'] - 1)
            <flux:input wire:key="band-bound-{{ $row }}" wire:model="settings.band_bounds.{{ $row }}" class="max-w-32" :label="__('Grade boundary')" :aria-label="__('Grade boundary below feedback :number', ['number' => $row + 1])" />
        @endif
    @endfor
    <p class="font-medium">{{ __('Grade boundary') }}: 0%</p>

    <div>
        <flux:button icon="plus" wire:click="$set('settings.band_rows', {{ min(50, (int) $settings['band_rows'] + 3) }})">{{ __('Add 3 more feedback fields') }}</flux:button>
    </div>
</x-form-section>
