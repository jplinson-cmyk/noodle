@use('App\Workshop\Grading')
@php($second = $workshop->assessmentItem)

<div>
    @include('livewire.workshop.header', ['here' => $submission->title])

    <div class="space-y-6">
        <x-card class="space-y-4">
            @include('livewire.workshop.work')
            <div class="flex flex-wrap gap-2">
                @if ($canChange)
                    <flux:button :href="$submission->isExample() ? route('workshops.example', [$activity, $submission->id]) : route('workshops.submit', $activity)" wire:navigate>{{ __('Edit submission') }}</flux:button>
                @endif
                @if ($canAssess)
                    <flux:button variant="primary" :href="route('workshops.assess', [$activity, $submission->id])" wire:navigate>{{ __('Assess') }}</flux:button>
                @endif
            </div>
        </x-card>

        @if ($staff && ! $submission->isExample() && $submission->finalPercent() !== null)
            <p class="font-semibold">{{ __('Grade for submission: :points of :max', ['points' => Grading::points($submission->finalPercent(), $item), 'max' => (float) $item->max_points]) }}</p>
        @endif

        @if ($canEvaluate)
            <x-card>
                <form wire:submit="saveGrade" class="space-y-6">
                    <h2 class="text-lg font-bold text-ink">{{ __('Grade and feedback for the author') }}</h2>
                    <flux:input type="number" min="0" :max="(float) $item->max_points" step="0.01" class="max-w-48" wire:model="grade" :label="__('Override grade for submission (0 to :max)', ['max' => (float) $item->max_points])" :description="__('Leave empty to use the calculated grade.')" />
                    <x-markdown-editor wire:model="feedback" :label="__('Feedback for the author')" rows="4" />
                    <flux:checkbox wire:model="publish" :label="__('Publish this submission')" :description="__('Others in the workshop can read it, with the name of the author, when the workshop is closed.')" />
                    <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                </form>
            </x-card>
        @endif

        @if ($heldBack)
            <x-alert>{{ __('The assessments of your work are not visible at the moment.') }}</x-alert>
        @endif

        @foreach ($assessments as $assessment)
            <x-card wire:key="assessment-{{ $assessment->id }}" class="space-y-4">
                <h2 class="text-lg font-bold text-ink">
                    @if ($staff)
                        {{ __('Assessment by :name', ['name' => $assessment->user->name]) }}
                    @elseif ($assessment->user_id === $submission->user_id)
                        {{ __('Your own assessment') }}
                    @else
                        {{ __('Assessment :number', ['number' => $loop->iteration]) }}
                    @endif
                </h2>

                @if ($assessment->assessed_at)
                    <p>
                        {{ __('Grade: :points of :max', ['points' => Grading::points((float) $assessment->percent, $item), 'max' => (float) $item->max_points]) }}
                        @if ($staff && $second && $assessment->finalQuality() !== null)
                            <span class="block text-muted">{{ __('Grade for assessment: :points of :max', ['points' => Grading::points($assessment->finalQuality(), $second), 'max' => (float) $second->max_points]) }}</span>
                        @endif
                    </p>
                    @include('livewire.workshop.assessment')
                @else
                    <p class="text-muted">{{ __('Not assessed yet.') }}</p>
                @endif

                @if ($canEvaluate && $assessment->user_id !== auth()->id())
                    <form wire:submit="saveReview({{ $assessment->id }})" class="space-y-4 border-t border-line pt-4">
                        <div class="grid gap-4 sm:grid-cols-2">
                            <flux:input type="number" min="0" max="16" wire:model="reviews.{{ $assessment->id }}.weight" :label="__('Assessment weight')" :description="__('How much it counts in the grade for submission.')" />
                            @if ($second)
                                <flux:input type="number" min="0" :max="(float) $second->max_points" step="0.01" wire:model="reviews.{{ $assessment->id }}.grade" :label="__('Override grade for assessment (0 to :max)', ['max' => (float) $second->max_points])" :description="__('Leave empty to use the calculated grade.')" />
                            @endif
                        </div>
                        <flux:textarea wire:model="reviews.{{ $assessment->id }}.feedback" :label="__('Feedback for the assessor')" rows="3" />
                        <flux:button type="submit">
                            {{ __('Save changes') }}<span class="sr-only"> {{ __('to the assessment by :name', ['name' => $assessment->user->name]) }}</span>
                        </flux:button>
                    </form>
                @endif
            </x-card>
        @endforeach

        @if ($staff && ! $submission->isExample() && $assessments->isEmpty())
            <p class="text-muted">{{ __('Nobody has been asked to assess this yet.') }}</p>
        @endif
    </div>
</div>
