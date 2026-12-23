@php
    $kind = $type->value;
    $percent = fn (int|float $grade) => $grade == 0 ? __('None') : round($grade, 5).'%';
    $choice = $type->isChoice();
    $scored = ! in_array($kind, ['essay', 'description'], true);
    $combined = in_array($kind, ['single_choice', 'multiple_choice', 'matching', 'ordering', 'gap_select'], true);
    $textHelp = match ($kind) {
        'gap_select' => __('Write [[1]] where the first word belongs, [[2]] for the second, and so on.'),
        'cloze' => __('Write a gap as {1:SHORTANSWER:=Paris}. Other types: NUMERICAL, MULTICHOICE, MULTIRESPONSE. Put = before a right answer, ~ between answers, # before feedback and %50% before an answer worth half.'),
        'calculated' => __('Write numbers that change as {x}. Use letters, digits and _ in their names.'),
        default => null,
    };
@endphp

<div>
    <x-page-header :title="$title" :breadcrumbs="[
        ['label' => __('My courses'), 'url' => route('my.courses')],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        $quiz ? ['label' => $quiz->title, 'url' => $back] : ['label' => __('Question bank'), 'url' => $back],
        ['label' => $title, 'url' => null],
    ]">
        <x-slot:icon><span class="flex size-12 items-center justify-center rounded-md bg-accent-soft text-accent-content"><flux:icon :name="$type->icon()" aria-hidden="true" /></span></x-slot:icon>
        {{ $type->label() }}@if ($version), {{ __('version :number', ['number' => $version]) }}@endif
    </x-page-header>

    <div role="status" aria-live="polite">
        @if ($status)
            <p class="mb-4 rounded-md border border-line bg-sunk px-4 py-3">{{ $status }}</p>
        @endif
    </div>

    <form wire:submit="save">
        <x-form-section :title="__('General')" open>
            <div class="space-y-6">
                @include('livewire.quizzes.authoring.partials.category-fields', ['field' => 'category_id'])
                <flux:input wire:model="form.name" maxlength="255" :label="__('Question name')" :description="__('Only staff see it. It helps you find the question again.')" required />
                <x-markdown-editor wire:model="form.text" :label="__('Question text')" :description="$textHelp" rows="6" />
                @if ($kind !== 'description')
                    <flux:input wire:model="form.default_mark" inputmode="decimal" class="max-w-32" :label="__('Default mark')" required />
                @endif
                <flux:select wire:model="state" :label="__('Question status')" :description="__('A draft cannot be added to a quiz.')">
                    <option value="ready">{{ __('Ready') }}</option>
                    <option value="draft">{{ __('Draft') }}</option>
                </flux:select>
                <x-markdown-editor wire:model="form.general_feedback" :label="__('General feedback')" :description="__('Everyone gets it, whatever they answered.')" rows="3" />
                <flux:input wire:model="id_number" maxlength="100" class="max-w-xs" :label="__('ID number')" />

                @if ($choice)
                    <flux:select wire:model.boolean.live="form.multiple" :label="__('One or multiple answers?')">
                        <option value="false">{{ __('One answer only') }}</option>
                        <option value="true">{{ __('Multiple answers allowed') }}</option>
                    </flux:select>
                    @if ($form['multiple'])
                        <flux:checkbox wire:model="form.all_or_nothing" :label="__('All or nothing: the mark counts only when every right choice and no other is ticked')" />
                    @endif
                @endif
                @if ($choice || $kind === 'matching')
                    <flux:checkbox wire:model="form.shuffle" :label="$choice ? __('Shuffle the choices') : __('Shuffle the items')" :description="__('Works only when the quiz also shuffles within questions.')" />
                @endif
                @if ($choice)
                    <flux:select wire:model="form.numbering" :label="__('Number the choices?')">
                        <option value="abc">a., b., c.</option>
                        <option value="ABCD">A., B., C.</option>
                        <option value="123">1., 2., 3.</option>
                        <option value="none">{{ __('No numbering') }}</option>
                    </flux:select>
                    <flux:checkbox wire:model="form.instructions" :label="__('Show standard instructions, such as Choose one.')" />
                @endif
                @if ($kind === 'short_answer')
                    <flux:select wire:model.boolean="form.case_sensitive" :label="__('Case sensitivity')">
                        <option value="false">{{ __('No, capitals do not matter') }}</option>
                        <option value="true">{{ __('Yes, capitals must match') }}</option>
                    </flux:select>
                @endif
                @if ($kind === 'true_false')
                    <flux:select wire:model="form.right" :label="__('Right answer')">
                        <option value="true">{{ __('True') }}</option>
                        <option value="false">{{ __('False') }}</option>
                    </flux:select>
                    <flux:textarea wire:model="form.feedback_true" rows="2" :label="__('Feedback for the answer True')" />
                    <flux:textarea wire:model="form.feedback_false" rows="2" :label="__('Feedback for the answer False')" />
                @endif
            </div>
        </x-form-section>

        @if ($choice)
            <x-form-section :title="__('Answers')" open>
                <div class="space-y-4">
                    <p class="text-sm text-muted">{{ $form['multiple'] ? __('Grades above zero must add up to 100%. Empty choices are left out.') : __('One choice must be worth 100%. Empty choices are left out.') }}</p>
                    <flux:error name="form.choices" :deep="false" />
                    @foreach ($form['choices'] as $i => $row)
                        <fieldset wire:key="choice-{{ $row['id'] }}" class="space-y-3 rounded-md border border-line bg-sunk p-3">
                            <legend class="sr-only">{{ __('Choice :n', ['n' => $i + 1]) }}</legend>
                            <flux:textarea id="choices-{{ $i }}" wire:model="form.choices.{{ $i }}.text" rows="1" :label="__('Choice :n', ['n' => $i + 1])" />
                            @include('livewire.quizzes.authoring.partials.grade-and-feedback', ['path' => "form.choices.{$i}"])
                        </fieldset>
                    @endforeach
                    <flux:button icon="plus" wire:click="addRows('choices')">{{ __('Blanks for 3 more choices') }}</flux:button>
                </div>
            </x-form-section>
        @endif

        @if (in_array($kind, ['short_answer', 'numeric', 'calculated'], true))
            <x-form-section :title="__('Answers')" open>
                <div class="space-y-4">
                    <p class="text-sm text-muted">
                        {{ match ($kind) {
                            'short_answer' => __('The first answer that fits counts. Use * for any text, such as *Paris*. Empty answers are left out.'),
                            'numeric' => __('The first answer that fits counts. Error is how far off a number may be. Empty answers are left out.'),
                            default => __('Write the answer as a formula, such as {a} * {b} + 2. You can use + - * / ^ ( ) and functions such as sqrt, sin, round and pi().'),
                        } }}
                    </p>
                    @foreach ($form['answers'] as $i => $row)
                        <fieldset wire:key="answer-{{ $i }}" class="space-y-3 rounded-md border border-line bg-sunk p-3">
                            <legend class="sr-only">{{ __('Answer :n', ['n' => $i + 1]) }}</legend>
                            <div class="grid gap-3 sm:grid-cols-[1fr_10rem]">
                                <flux:input id="answers-{{ $i }}" wire:model="form.answers.{{ $i }}.text" maxlength="255" :label="$kind === 'calculated' ? __('Formula :n', ['n' => $i + 1]) : __('Answer :n', ['n' => $i + 1])" />
                                @if ($kind !== 'short_answer')
                                    <flux:input wire:model="form.answers.{{ $i }}.tolerance" inputmode="decimal" :label="__('Error (+/-)')" />
                                @endif
                            </div>
                            @include('livewire.quizzes.authoring.partials.grade-and-feedback', ['path' => "form.answers.{$i}"])
                        </fieldset>
                    @endforeach
                    <flux:button icon="plus" wire:click="addRows('answers')">{{ __('Blanks for 3 more answers') }}</flux:button>
                </div>
            </x-form-section>
        @endif

        @if ($kind === 'numeric')
            <x-form-section :title="__('Unit handling')">
                <div class="space-y-6">
                    <flux:select wire:model.live="form.unit_mode" :label="__('Unit handling')">
                        <option value="none">{{ __('Units are not used. Only the number counts.') }}</option>
                        <option value="optional">{{ __('Units are optional. If one is given, the number is converted.') }}</option>
                        <option value="required">{{ __('The unit must be given, and it counts.') }}</option>
                    </flux:select>
                    @if ($form['unit_mode'] !== 'none')
                        <flux:input wire:model="form.unit_penalty" inputmode="decimal" class="max-w-32" :label="__('Penalty for a wrong unit')" :description="__('A share of the mark, from 0 to 1.')" />
                        <flux:select wire:model="form.unit_input" :label="__('Students give the unit')">
                            <option value="text">{{ __('in the same box as the number') }}</option>
                            <option value="select">{{ __('from a menu') }}</option>
                        </flux:select>
                        <p class="text-sm text-muted">{{ __('The multiplier turns the answers above into this unit. With m at 1, cm is 100.') }}</p>
                        @foreach ($form['units'] as $i => $row)
                            <div wire:key="unit-{{ $i }}" class="grid gap-3 sm:grid-cols-2">
                                <flux:input id="units-{{ $i }}" wire:model="form.units.{{ $i }}.name" maxlength="30" :label="__('Unit :n', ['n' => $i + 1])" />
                                <flux:input wire:model="form.units.{{ $i }}.multiplier" inputmode="decimal" :label="__('Multiplier')" />
                            </div>
                        @endforeach
                        <flux:button icon="plus" wire:click="addRows('units', 2)">{{ __('Blanks for 2 more units') }}</flux:button>
                    @endif
                </div>
            </x-form-section>
        @endif

        @if ($kind === 'calculated')
            <x-form-section :title="__('Changing numbers')" open>
                <div class="space-y-4">
                    <flux:button icon="magnifying-glass" wire:click="findWildcards">{{ __('Find the numbers in the text and formulas') }}</flux:button>
                    <flux:error name="form.wildcards" :deep="false" />
                    @foreach ($form['wildcards'] as $i => $row)
                        <fieldset wire:key="wildcard-{{ $row['name'] }}" class="grid gap-3 rounded-md border border-line bg-sunk p-3 sm:grid-cols-3">
                            <legend class="sr-only">{{ $row['name'] }}</legend>
                            <flux:input wire:model="form.wildcards.{{ $i }}.min" inputmode="decimal" :label="__(':name, lowest', ['name' => '{'.$row['name'].'}'])" />
                            <flux:input wire:model="form.wildcards.{{ $i }}.max" inputmode="decimal" :label="__('Highest')" />
                            <flux:input wire:model="form.wildcards.{{ $i }}.decimals" type="number" min="0" max="4" :label="__('Decimal places')" />
                        </fieldset>
                    @endforeach
                    <flux:input wire:model="form.decimals" type="number" min="0" max="8" class="max-w-32" :label="__('Decimal places of the right answer')" />
                </div>
            </x-form-section>
        @endif

        @if ($kind === 'essay')
            <x-form-section :title="__('Response options')" open>
                <div class="space-y-6">
                    <flux:select wire:model="form.format" :label="__('Response format')">
                        <option value="editor">{{ __('Text editor') }}</option>
                        <option value="editor_files">{{ __('Text editor with files in the text') }}</option>
                        <option value="plain">{{ __('Plain text') }}</option>
                        <option value="monospaced">{{ __('Plain text, all letters the same width') }}</option>
                        <option value="none">{{ __('No online text, only files') }}</option>
                    </flux:select>
                    <flux:select wire:model.boolean="form.required" :label="__('Require text')">
                        <option value="true">{{ __('The student must write something') }}</option>
                        <option value="false">{{ __('Text is optional') }}</option>
                    </flux:select>
                    <flux:select wire:model="form.lines" :label="__('Input box size')">
                        @foreach (range(5, 40, 5) as $lines)
                            <option value="{{ $lines }}">{{ __(':n lines', ['n' => $lines]) }}</option>
                        @endforeach
                    </flux:select>
                    <flux:select wire:model="form.attachments" :label="__('Allow attachments')">
                        @foreach (App\Quizzes\Authoring\QuestionFields::ATTACHMENTS as $most)
                            <option value="{{ $most }}">{{ match ($most) { 0 => __('No'), -1 => __('Unlimited'), default => $most } }}</option>
                        @endforeach
                    </flux:select>
                    <flux:select wire:model="form.attachments_required" :label="__('Require attachments')" :description="__('Students see how many are needed. An answer with fewer still reaches the marker.')">
                        <option value="0">{{ __('Attachments are optional') }}</option>
                        @foreach ([1, 2, 3] as $needed)
                            <option value="{{ $needed }}">{{ $needed }}</option>
                        @endforeach
                    </flux:select>
                    <flux:input wire:model="form.file_types" maxlength="200" :label="__('Accepted file types')" :description="__('For example: pdf, docx, png. Leave it empty for every type this site takes.')" />
                    <flux:input wire:model="form.max_file_mb" type="number" min="1" max="1000" class="max-w-32" :label="__('Maximum file size in MB')" :description="__('Leave it empty for the limit of this site.')" />
                </div>
            </x-form-section>
            <x-form-section :title="__('Response template')">
                <x-markdown-editor wire:model="form.template" :label="__('Response template')" :description="__('The box starts with this text.')" rows="4" />
            </x-form-section>
            <x-form-section :title="__('Information for markers')">
                <x-markdown-editor wire:model="form.grader_info" :label="__('Information for markers')" :description="__('Only staff see it, while they mark.')" rows="4" />
            </x-form-section>
        @endif

        @if ($kind === 'matching')
            <x-form-section :title="__('Answers')" open>
                <div class="space-y-4">
                    <p class="text-sm text-muted">{{ __('Write at least two items and three answers. An answer without an item is an extra wrong one.') }}</p>
                    <flux:error name="form.pairs" :deep="false" />
                    @foreach ($form['pairs'] as $i => $row)
                        <fieldset wire:key="pair-{{ $i }}" class="grid gap-3 rounded-md border border-line bg-sunk p-3 sm:grid-cols-2">
                            <legend class="sr-only">{{ __('Pair :n', ['n' => $i + 1]) }}</legend>
                            <flux:textarea id="pairs-{{ $i }}" wire:model="form.pairs.{{ $i }}.stem" rows="1" :label="__('Question :n', ['n' => $i + 1])" />
                            <flux:input wire:model="form.pairs.{{ $i }}.answer" maxlength="1000" :label="__('Answer')" />
                        </fieldset>
                    @endforeach
                    <flux:button icon="plus" wire:click="addRows('pairs')">{{ __('Blanks for 3 more questions') }}</flux:button>
                </div>
            </x-form-section>
        @endif

        @if ($kind === 'gap_select')
            <x-form-section :title="__('Choices')" open>
                <div class="space-y-4">
                    <p class="text-sm text-muted">{{ __('Each gap offers the words of the same group as its right word, in a mixed order.') }}</p>
                    <flux:error name="form.words" :deep="false" />
                    @foreach ($form['words'] as $i => $row)
                        <div wire:key="word-{{ $i }}" class="grid gap-3 sm:grid-cols-[1fr_8rem]">
                            <flux:input id="words-{{ $i }}" wire:model="form.words.{{ $i }}.text" maxlength="1000" :label="__('Word [[:n]]', ['n' => $i + 1])" />
                            <flux:select wire:model="form.words.{{ $i }}.group" :label="__('Group')">
                                @foreach (range(1, 20) as $group)
                                    <option value="{{ $group }}">{{ $group }}</option>
                                @endforeach
                            </flux:select>
                        </div>
                    @endforeach
                    <flux:button icon="plus" wire:click="addRows('words')">{{ __('Blanks for 3 more words') }}</flux:button>
                </div>
            </x-form-section>
        @endif

        @if ($kind === 'ordering')
            <x-form-section :title="__('Items')" open>
                <div class="space-y-4">
                    <p class="text-sm text-muted">{{ __('Write the items in the right order. Students get them mixed. Each item in its right place earns part of the mark.') }}</p>
                    <flux:error name="form.items" :deep="false" />
                    @foreach ($form['items'] as $i => $row)
                        <flux:input wire:key="item-{{ $i }}" id="items-{{ $i }}" wire:model="form.items.{{ $i }}.text" maxlength="1000" :label="__('Item :n', ['n' => $i + 1])" />
                    @endforeach
                    <flux:button icon="plus" wire:click="addRows('items')">{{ __('Blanks for 3 more items') }}</flux:button>
                </div>
            </x-form-section>
        @endif

        @if ($combined)
            <x-form-section :title="__('Combined feedback')">
                <div class="space-y-4">
                    <flux:textarea wire:model="form.combined.correct" rows="2" :label="__('For any right answer')" />
                    <flux:textarea wire:model="form.combined.partial" rows="2" :label="__('For any partly right answer')" />
                    <flux:textarea wire:model="form.combined.incorrect" rows="2" :label="__('For any wrong answer')" />
                    <flux:checkbox wire:model="form.show_count" :label="__('Show how many parts are right when the answer is partly right')" />
                </div>
            </x-form-section>
        @endif

        @if ($scored)
            <x-form-section :title="__('Multiple tries')">
                <div class="space-y-4">
                    <p class="text-sm text-muted">{{ __('Used by quizzes that let students try a question again.') }}</p>
                    <flux:select wire:model="form.penalty" :label="__('Penalty for each wrong try')">
                        @foreach (array_unique([...App\Quizzes\Authoring\QuestionFields::PENALTIES, (float) $form['penalty']]) as $penalty)
                            <option value="{{ App\Quizzes\Authoring\QuestionFields::number($penalty) }}">{{ $percent($penalty) }}</option>
                        @endforeach
                    </flux:select>
                    @foreach ($form['hints'] as $i => $row)
                        <fieldset wire:key="hint-{{ $i }}" class="space-y-3 rounded-md border border-line bg-sunk p-3">
                            <legend class="sr-only">{{ __('Hint :n', ['n' => $i + 1]) }}</legend>
                            <flux:textarea id="hints-{{ $i }}" wire:model="form.hints.{{ $i }}.text" rows="2" :label="__('Hint :n', ['n' => $i + 1])" />
                            @if ($combined || $kind === 'cloze')
                                <flux:checkbox wire:model="form.hints.{{ $i }}.clear" :label="__('Clear wrong parts of the answer')" />
                                <flux:checkbox wire:model="form.hints.{{ $i }}.count" :label="__('Show the number of right parts')" />
                            @endif
                        </fieldset>
                    @endforeach
                    <flux:button icon="plus" wire:click="addRows('hints', 1)">{{ __('Add hint') }}</flux:button>
                </div>
            </x-form-section>
        @endif

        <x-form-section :title="__('Tags')">
            <flux:input wire:model="tags" maxlength="1000" :label="__('Tags')" :description="__('Separate tags with commas. Use them to find questions and to pick random ones.')" />
            @include('livewire.quizzes.authoring.partials.tag-offers')
        </x-form-section>

        <div class="mt-6 flex flex-wrap gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            <flux:button wire:click="save(true)">{{ __('Save changes and continue editing') }}</flux:button>
            <flux:button :href="$back" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
