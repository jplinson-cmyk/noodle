@php($rubric = $method === 'rubric')

<div class="space-y-6">
    @include('livewire.activities.header', ['heading' => __('Advanced grading')])

    <div class="flex flex-wrap items-end gap-4">
        <flux:select wire:model.live="method" :label="__('Grading method')" class="w-64">
            @foreach (\App\Assignments\AssignmentType::gradingMethods() as $value => $label)
                <option value="{{ $value }}">{{ $label }}</option>
            @endforeach
        </flux:select>
        @if ($method !== 'simple')
            <x-badge class="mb-2" :tone="$this->form?->status === 'ready' ? 'success' : 'neutral'">
                {{ match ($this->form?->status) { 'ready' => __('Ready for use'), 'draft' => __('Draft'), default => __('Not defined yet') } }}
            </x-badge>
        @endif
    </div>

    @if ($method === 'simple')
        <x-alert>{{ __('Markers type one grade. Choose a rubric or a marking guide to grade by criteria.') }}</x-alert>
    @else
        @if ($isUsed)
            <x-alert tone="warning">{{ __('Work has been graded with this. You can change texts, but grades already given stay as they are until somebody grades the work again.') }}</x-alert>
        @endif

        <form wire:submit="save" wire:key="form-{{ $method }}" class="space-y-6">
            <x-card class="space-y-6">
                <flux:input wire:model="name" :label="__('Name')" maxlength="200" required />
                <x-markdown-editor wire:model="description" :label="__('Description')" rows="3" />
            </x-card>

            <section aria-labelledby="criteria" class="space-y-4">
                <h2 id="criteria" class="text-2xl/7 font-bold">{{ __('Criteria') }}</h2>
                <p class="text-muted">
                    {{ $rubric ? __('The marker picks one level for each criterion.') : __('The marker gives each criterion a score.') }}
                    {{ __('The sum is turned into a grade out of :max.', ['max' => $maximum]) }}
                </p>
                <flux:error name="criteria" :deep="false" />

                @foreach ($criteria as $index => $criterion)
                    <x-card wire:key="criterion-{{ $criterion['id'] ?? 'new' }}-{{ $index }}" class="space-y-4">
                        <div class="flex flex-wrap items-end gap-2">
                            <div class="min-w-56 flex-1">
                                <flux:input wire:model="criteria.{{ $index }}.title" :label="__('Criterion :number', ['number' => $index + 1])" maxlength="200" />
                            </div>
                            @unless ($rubric)
                                <flux:input type="number" min="0.01" step="0.01" wire:model="criteria.{{ $index }}.max_points" :label="__('Maximum score')" class="w-36!" />
                            @endunless
                            <flux:button variant="ghost" icon="arrow-up" wire:click="moveCriterion({{ $index }}, -1)" :disabled="$loop->first" :aria-label="__('Move criterion :number up', ['number' => $index + 1])" />
                            <flux:button variant="ghost" icon="arrow-down" wire:click="moveCriterion({{ $index }}, 1)" :disabled="$loop->last" :aria-label="__('Move criterion :number down', ['number' => $index + 1])" />
                            <flux:button variant="ghost" icon="document-duplicate" wire:click="duplicateCriterion({{ $index }})" :aria-label="__('Copy criterion :number', ['number' => $index + 1])" />
                            <flux:button variant="ghost" icon="trash" wire:click="removeCriterion({{ $index }})" :aria-label="__('Delete criterion :number', ['number' => $index + 1])" />
                        </div>

                        @if ($rubric)
                            <ul class="flex flex-wrap gap-3">
                                @foreach ($criterion['levels'] as $place => $level)
                                    <li wire:key="level-{{ $index }}-{{ $level['id'] ?? 'new' }}-{{ $place }}" class="min-w-44 flex-1 space-y-2 rounded-md border border-line p-3">
                                        <flux:textarea wire:model="criteria.{{ $index }}.levels.{{ $place }}.body" :label="__('Level :number', ['number' => $place + 1])" rows="3" maxlength="2000" />
                                        <div class="flex items-end gap-2">
                                            <flux:input type="number" min="0" step="0.01" wire:model="criteria.{{ $index }}.levels.{{ $place }}.points" :label="__('Points')" />
                                            <flux:button variant="ghost" icon="trash" wire:click="removeLevel({{ $index }}, {{ $place }})" :aria-label="__('Delete level :level of criterion :number', ['level' => $place + 1, 'number' => $index + 1])" />
                                        </div>
                                    </li>
                                @endforeach
                            </ul>
                            <flux:error name="criteria.{{ $index }}.levels" :deep="false" />
                            <flux:button size="sm" icon="plus" wire:click="addLevel({{ $index }})">{{ __('Add level') }}</flux:button>
                        @else
                            <div class="grid gap-4 md:grid-cols-2">
                                <flux:textarea wire:model="criteria.{{ $index }}.student_text" :label="__('Description for students')" rows="3" maxlength="5000" />
                                <flux:textarea wire:model="criteria.{{ $index }}.marker_text" :label="__('Description for markers')" rows="3" maxlength="5000" />
                            </div>
                        @endif
                    </x-card>
                @endforeach

                <flux:button icon="plus" wire:click="addCriterion">{{ __('Add criterion') }}</flux:button>
            </section>

            <section aria-labelledby="saved-comments" class="space-y-3">
                <h2 id="saved-comments" class="text-2xl/7 font-bold">{{ __('Frequently used comments') }}</h2>
                <p class="text-muted">{{ __('Markers can add these to a comment with one choice.') }} {{ $rubric ? __('For a rubric this also needs "Markers can write a comment for each criterion", under Options.') : '' }}</p>
                @foreach ($comments as $index => $comment)
                    <div wire:key="comment-{{ $index }}" class="flex items-end gap-2">
                        <div class="flex-1">
                            <flux:textarea wire:model="comments.{{ $index }}" :label="__('Comment :number', ['number' => $index + 1])" rows="2" maxlength="2000" />
                        </div>
                        <flux:button variant="ghost" icon="trash" wire:click="removeComment({{ $index }})" :aria-label="__('Delete comment :number', ['number' => $index + 1])" />
                    </div>
                @endforeach
                <flux:button icon="plus" wire:click="addComment">{{ __('Add comment') }}</flux:button>
            </section>

            <x-card class="space-y-4">
                <h2 class="text-2xl/7 font-bold">{{ __('Options') }}</h2>
                <flux:checkbox wire:model="options.preview" :label="$rubric ? __('Students can read the rubric before they are graded') : __('Students can read the guide before they are graded')" />
                <flux:checkbox wire:model="options.show_points" :label="__('Students see the points')" />
                @if ($rubric)
                    <flux:checkbox wire:model="options.comments" :label="__('Markers can write a comment for each criterion')" />
                    <flux:checkbox wire:model="options.show_comments" :label="__('Students see those comments')" />
                    <flux:checkbox wire:model="options.keep_minimum" :label="__('The lowest levels keep their points')" :description="__('Off: the lowest level everywhere gives a grade of 0.')" />
                @endif
            </x-card>

            <x-sticky-footer>
                <div class="flex flex-wrap gap-2">
                    <flux:button type="submit" variant="primary">{{ __('Save and make it ready') }}</flux:button>
                    <flux:button wire:click="save(false)">{{ __('Save as draft') }}</flux:button>
                    <flux:button :href="route('activities.show', $activity)" wire:navigate>{{ __('Cancel') }}</flux:button>
                </div>
            </x-sticky-footer>
        </form>
    @endif
</div>
