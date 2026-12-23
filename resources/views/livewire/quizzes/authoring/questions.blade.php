@use('App\Quizzes\QuizType')
@php
    $menu = 'rounded-lg border border-line-strong bg-surface px-2 py-1.5 text-ink';
    $lastPage = $allSlots->max('page') ?? 1;
    $createUrl = fn (?int $page) => route('courses.questions.create', array_filter(['course' => $activity->course, 'quiz' => $activity->id, 'page' => $page]));
@endphp

<div>
    <x-page-header
        :title="$activity->title"
        :breadcrumbs="[
            ['label' => $activity->course->code, 'url' => route('courses.show', $activity->course)],
            ['label' => $activity->title, 'url' => route('activities.show', $activity)],
            ['label' => __('Questions'), 'url' => null],
        ]"
    >
        <x-slot:icon><x-activity-icon type="quiz" /></x-slot:icon>
    </x-page-header>

    <x-tabs :label="__('Activity')" :items="QuizType::tabs($activity)" />

    <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="questions-title" tabindex="-1" class="text-2xl font-bold">{{ __('Questions') }}</h2>
        @if ($allSlots->isNotEmpty() && ! $problem)
            <flux:button :href="route('quizzes.preview', $activity)" icon="eye">{{ __('Preview quiz') }}</flux:button>
        @endif
    </div>

    <div role="status" aria-live="polite">
        @if ($status)
            <p class="mb-4 rounded-md border border-line bg-sunk px-4 py-3">{{ $status }}</p>
        @endif
    </div>

    @if (! $activity->is_visible)
        <x-alert class="mb-4">
            {{ __('This quiz is hidden from students. Show it when it is ready.') }}
            <flux:link :href="route('activities.edit', $activity)" wire:navigate>{{ __('Quiz settings') }}</flux:link>
        </x-alert>
    @endif

    @if ($problem)
        <x-alert tone="danger" class="mb-4">{{ $problem }} {{ __('Students cannot start an attempt until this is fixed.') }}</x-alert>
    @endif

    <div class="mb-4 flex flex-wrap items-end justify-between gap-4">
        <p>
            {{ __('Questions: :count', ['count' => $allSlots->count()]) }}
            <span class="block text-sm text-muted">{{ __('Changes apply to new attempts only. Attempts already started keep what they have.') }}</span>
        </p>
        <div class="flex flex-wrap items-end gap-x-6 gap-y-2">
            <form wire:submit="saveMaxPoints" class="flex flex-wrap items-center gap-2">
                <label for="max-points">{{ __('Maximum grade') }}</label>
                <input id="max-points" type="text" inputmode="decimal" wire:model="max_points" class="{{ $menu }} w-24" aria-describedby="max-points-error">
                <flux:button type="submit" size="sm">{{ __('Save') }}</flux:button>
                <flux:error name="max_points" id="max-points-error" class="w-full" />
            </form>
            <p>{{ __('Total of marks: :total', ['total' => number_format($total, 2)]) }}</p>
        </div>
    </div>

    @if ($allSlots->isNotEmpty())
        <div class="mb-4 flex flex-wrap items-center gap-2">
            <flux:modal.trigger name="repaginate">
                <flux:button>{{ __('Repaginate') }}</flux:button>
            </flux:modal.trigger>
            <flux:button wire:click="$toggle('selecting')" :aria-pressed="$selecting ? 'true' : 'false'">{{ $selecting ? __('Stop selecting') : __('Select multiple items') }}</flux:button>
            @if ($selecting)
                <flux:button variant="danger" wire:click="deleteSelected" wire:confirm="{{ __('Remove the selected questions from this quiz? They stay in the question bank.') }}">{{ __('Delete selected') }}</flux:button>
                <span class="flex gap-2 text-sm">
                    <button type="button" class="text-accent-content hover:underline" x-on:click="$wire.selected = @js($allSlots->pluck('id')->map(strval(...))->all())">{{ __('Select all') }}</button>
                    <span aria-hidden="true">/</span>
                    <button type="button" class="text-accent-content hover:underline" x-on:click="$wire.selected = []">{{ __('Deselect all') }}</button>
                </span>
            @endif
        </div>
    @endif

    @foreach ($sections as $section)
        @php $mine = $allSlots->where('section_id', $section->id); @endphp
        <section wire:key="section-{{ $section->id }}" aria-label="{{ $section->heading ?? __('Section without a heading') }}" class="mb-6">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-t-md border border-line bg-sunk px-3 py-2">
                <div class="w-full sm:w-auto sm:flex-1">
                    <input id="section-{{ $section->id }}" type="text" maxlength="200" value="{{ $section->heading }}" placeholder="{{ __('Section heading (optional)') }}" aria-label="{{ __('Section heading') }}"
                        wire:change="renameSection({{ $section->id }}, $event.target.value)" class="w-full rounded-sm border border-transparent bg-transparent px-2 py-1.5 text-lg font-bold hover:border-line-strong focus:border-line-strong focus:bg-surface">
                    <flux:error :name="'heading.'.$section->id" />
                </div>
                <label class="flex items-center gap-2">
                    <input type="checkbox" class="size-4 accent-(--color-accent)" @checked($section->shuffle) wire:change="shuffleSection({{ $section->id }}, $event.target.checked)">
                    {{ __('Shuffle') }}
                </label>
                @unless ($loop->first)
                    <flux:button size="sm" variant="ghost" icon="trash" wire:click="removeSection({{ $section->id }})" wire:confirm="{{ __('Delete this heading? Its questions join the section above.') }}" :aria-label="__('Delete heading :heading', ['heading' => $section->heading])" />
                @endunless
            </div>

            <div class="rounded-b-md border border-t-0 border-line p-2 sm:p-3">
                @if ($allSlots->isEmpty())
                    <x-empty-state icon="question-mark-circle" :title="__('No questions yet')">{{ __('Write a new question or pick some from the question bank.') }}</x-empty-state>
                @elseif ($mine->isEmpty())
                    <p class="p-3 text-muted">{{ __('This section has no questions. Move one here or delete the heading.') }}</p>
                @endif

                @foreach ($mine->groupBy('page') as $page => $onPage)
                    <div wire:key="page-{{ $section->id }}-{{ $page }}" class="mb-3">
                        <h3 class="px-1 py-1 text-sm font-semibold text-muted">{{ __('Page :page', ['page' => $page]) }}</h3>
                        <ul class="space-y-1" wire:sort="sortSlot" wire:sort:group-id="{{ $page }}" wire:sort:config="{ handle: '[data-slot-handle]' }" wire:sort:group="slots">
                            @foreach ($onPage as $slot)
                                @include('livewire.quizzes.authoring.partials.slot')
                            @endforeach
                        </ul>
                        @if ($page < $lastPage)
                            @include('livewire.quizzes.authoring.partials.add-menu', ['addPage' => $page])
                        @endif
                    </div>
                @endforeach

                @if ($loop->last)
                    @include('livewire.quizzes.authoring.partials.add-menu', ['addPage' => null])
                @endif
            </div>
        </section>
    @endforeach

    <flux:modal name="repaginate" class="w-full max-w-md">
        <form wire:submit="repaginate" class="space-y-4">
            <flux:heading level="2" size="lg">{{ __('Repaginate') }}</flux:heading>
            <flux:select wire:model="per_page" :label="__('Questions per page')">
                @foreach (array_unique([...range(1, 10), ...((int) $per_page > 10 ? [(int) $per_page] : [])]) as $number)
                    <option value="{{ $number }}">{{ $number }}</option>
                @endforeach
                <option value="0">{{ __('All questions on one page') }}</option>
            </flux:select>
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Go') }}</flux:button>
            </div>
        </form>
    </flux:modal>

    <flux:modal name="bank" class="w-full max-w-3xl">
        @if ($dialog === 'bank')
            <form wire:submit="addPicked" class="space-y-4">
                <flux:heading level="2" size="lg">{{ __('Add from question bank') }}</flux:heading>
                @include('livewire.quizzes.authoring.partials.category-fields', ['field' => 'category_id', 'live' => true, 'subLabel' => __('Also show questions from subcategories')])
                <flux:input type="search" icon="magnifying-glass" wire:model.live.debounce.300ms="search" :label="__('Search')" />

                <fieldset class="max-h-80 overflow-y-auto rounded-md border border-line">
                    <legend class="sr-only">{{ __('Questions') }}</legend>
                    @forelse ($bank as $question)
                        <label wire:key="bank-{{ $question->id }}" @class(['flex items-start gap-3 border-b border-line px-3 py-2 last:border-0', 'text-muted' => $question->in_quiz])>
                            <input type="checkbox" value="{{ $question->id }}" wire:model="picked" @disabled($question->in_quiz) class="mt-1 size-4 accent-(--color-accent)">
                            <flux:icon :name="$question->type->icon()" variant="mini" class="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                            <span class="min-w-0 wrap-anywhere">
                                <span class="font-medium">{{ $question->latestVersion->name }}</span>
                                <span class="text-sm text-muted">{{ $question->type->label() }}. {{ Str::limit(Str::squish($question->latestVersion->text), 80) }}</span>
                                @if ($question->in_quiz)
                                    <x-badge>{{ __('Already in this quiz') }}</x-badge>
                                @endif
                            </span>
                        </label>
                    @empty
                        <p class="p-4 text-muted">{{ __('No ready questions here.') }}</p>
                    @endforelse
                </fieldset>
                @if ($bank->count() === 100)
                    <p class="text-sm text-muted">{{ __('Only the newest 100 are shown. Search to find older ones.') }}</p>
                @endif
                <flux:error name="picked" />

                <div class="flex flex-wrap justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Add selected questions to the quiz') }}</flux:button>
                </div>
            </form>
        @endif
    </flux:modal>

    <flux:modal name="random" class="w-full max-w-lg">
        @if ($random)
            <form wire:submit="addRandom" class="space-y-4">
                <flux:heading level="2" size="lg">{{ $editingId ? __('Edit random question') : __('Add a random question') }}</flux:heading>
                @include('livewire.quizzes.authoring.partials.category-fields', ['field' => 'category_id', 'live' => true, 'subLabel' => __('Include subcategories')])

                @if ($random['tags']->isNotEmpty())
                    <fieldset class="space-y-2">
                        <legend class="font-medium">{{ __('Only questions with all of these tags') }}</legend>
                        <div class="flex max-h-32 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
                            @foreach ($random['tags'] as $tag)
                                <label class="flex items-center gap-2"><input type="checkbox" value="{{ $tag }}" wire:model.live="tags" class="size-4 accent-(--color-accent)"> {{ $tag }}</label>
                            @endforeach
                        </div>
                    </fieldset>
                @endif

                <p aria-live="polite">{{ trans_choice(':count ready question is left to draw.|:count ready questions are left to draw.', $random['available']) }}</p>
                @unless ($editingId)
                    <flux:input wire:model="count" type="number" min="1" class="max-w-32" :label="__('Number of random questions')" />
                @endunless

                <div class="flex flex-wrap justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ $editingId ? __('Save changes') : __('Add random question') }}</flux:button>
                </div>
            </form>
        @endif
    </flux:modal>

    @include('livewire.quizzes.authoring.partials.type-chooser')
</div>
