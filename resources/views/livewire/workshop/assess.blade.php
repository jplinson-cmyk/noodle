@use('App\Enums\WorkshopStrategy')
@use('App\Workshop\Grading')

<div>
    @include('livewire.workshop.header', ['here' => __('Assessment')])

    <div class="space-y-6">
        <x-card>
            @include('livewire.workshop.work')
        </x-card>

        @if (! $canAssess)
            @if (! $own?->assessed_at && filled($refusal))
                <x-alert tone="warning">{{ $refusal }}</x-alert>
            @endif
        @elseif (! $formReady)
            <x-alert tone="warning">{{ __('The assessment form is not ready yet.') }}</x-alert>
        @else
            <x-card class="space-y-6">
                <h2 class="text-xl font-bold text-ink">{{ $submission->isExample() && $staff ? __('Reference assessment') : __('Assessment form') }}</h2>

                @if (filled($workshop->assessment_instructions))
                    <x-markdown :text="$workshop->assessment_instructions" />
                @endif

                <form wire:submit="save" class="space-y-6">
                    @foreach ($workshop->criteria as $criterion)
                        <fieldset wire:key="criterion-{{ $criterion->id }}" class="space-y-4 rounded-md border border-line p-4" aria-describedby="criterion-{{ $criterion->id }}">
                            <legend class="px-1 font-bold text-ink">{{ __('Criterion :number', ['number' => $loop->iteration]) }}</legend>
                            <div id="criterion-{{ $criterion->id }}">
                                <x-markdown :text="$criterion->description" />
                            </div>

                            @if ($workshop->strategy === WorkshopStrategy::Accumulative)
                                <flux:input type="number" min="0" :max="(float) $criterion->max_points" step="0.01" class="max-w-40" wire:model="answers.{{ $criterion->id }}.points" :label="__('Grade (0 to :max)', ['max' => (float) $criterion->max_points])" />
                            @elseif ($workshop->strategy === WorkshopStrategy::Errors)
                                <flux:radio.group wire:model="answers.{{ $criterion->id }}.points" :label="__('Your answer')">
                                    <flux:radio value="1" :label="$criterion->yes_label ?? __('Yes')" />
                                    <flux:radio value="0" :label="$criterion->no_label ?? __('No')" />
                                </flux:radio.group>
                            @elseif ($workshop->strategy === WorkshopStrategy::Rubric)
                                <flux:radio.group wire:model="answers.{{ $criterion->id }}.level" :label="__('Level')">
                                    @foreach ($criterion->levels as $level)
                                        <flux:radio :value="(string) $level->id" :label="$level->definition" :description="trans_choice('{1}:points point|[0,*]:points points', (float) $level->points, ['points' => (float) $level->points])" />
                                    @endforeach
                                </flux:radio.group>
                            @endif

                            @if ($workshop->strategy !== WorkshopStrategy::Rubric)
                                <flux:textarea wire:model="answers.{{ $criterion->id }}.comment" :label="__('Comment')" rows="3" />
                            @endif
                        </fieldset>
                    @endforeach

                    @if ($workshop->feedback_mode !== 'off')
                        <x-markdown-editor wire:model="feedback" :label="$workshop->feedback_mode === 'required' ? __('Overall feedback (required)') : __('Overall feedback')" rows="5" />
                    @endif

                    <div class="flex flex-wrap gap-2">
                        <flux:button type="submit" variant="primary">{{ $submission->isExample() ? __('Save') : __('Save and close') }}</flux:button>
                        @unless ($submission->isExample())
                            <flux:button wire:click="save('stay')">{{ __('Save and continue editing') }}</flux:button>
                            @if ($hasNext)
                                <flux:button wire:click="save('next')">{{ __('Save and show next') }}</flux:button>
                            @endif
                        @endunless
                        <flux:button :href="route('activities.show', $activity)" wire:navigate>{{ $submission->isExample() ? __('Back to the workshop') : __('Cancel') }}</flux:button>
                    </div>
                </form>
            </x-card>
        @endif

        @if ($own?->assessed_at && (! $canAssess || $reference))
            <x-card class="space-y-4">
                <h2 class="text-xl font-bold text-ink">{{ __('Your assessment') }}</h2>
                <p>{{ __('Grade you gave: :percent%', ['percent' => (float) $own->percent]) }}</p>
                @include('livewire.workshop.assessment', ['assessment' => $own])

                @if ($closed && $showsQuality && ! $submission->isExample())
                    @if ($own->finalQuality() !== null && $workshop->assessmentItem)
                        <p class="font-semibold">{{ __('Grade for this assessment: :points of :max', ['points' => Grading::points($own->finalQuality(), $workshop->assessmentItem), 'max' => (float) $workshop->assessmentItem->max_points]) }}</p>
                    @endif
                    @if (filled($own->reviewer_feedback))
                        <h3 class="font-semibold text-ink">{{ __('Feedback for you as the assessor') }}</h3>
                        <x-markdown :text="$own->reviewer_feedback" />
                    @endif
                @endif
            </x-card>
        @endif

        @if ($reference)
            <x-card class="space-y-4">
                <h2 class="text-xl font-bold text-ink">{{ __('Reference assessment') }}</h2>
                <p>{{ __('Grade given: :percent%', ['percent' => (float) $reference->percent]) }}</p>
                @include('livewire.workshop.assessment', ['assessment' => $reference])
            </x-card>
        @endif
    </div>
</div>
