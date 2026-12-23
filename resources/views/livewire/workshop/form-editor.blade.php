@use('App\Enums\WorkshopStrategy')
@php($strategy = $workshop->strategy)

<div>
    @include('livewire.workshop.header', ['here' => __('Assessment form')])

    <div class="space-y-4">
        <h2 class="text-xl font-bold text-ink">{{ $strategy->label() }}</h2>
        <p class="text-muted">
            {{ match ($strategy) {
                WorkshopStrategy::Accumulative => __('For each aspect, the assessor gives a grade and can add a comment.'),
                WorkshopStrategy::Comments => __('For each aspect, the assessor writes a comment. Assessed work always gets the full grade.'),
                WorkshopStrategy::Errors => __('For each statement, the assessor says yes or no. How often it is no decides the grade.'),
                WorkshopStrategy::Rubric => __('For each criterion, the assessor picks the level that fits best.'),
            } }}
        </p>

        <flux:error name="rows" :nested="false" />

        @if ($inUse)
            <x-alert tone="warning">{{ __('Someone has already assessed with this form, so it can no longer change.') }}</x-alert>
        @endif

        <form wire:submit="save">
            <fieldset @disabled($inUse) class="space-y-4">
                <legend class="sr-only">{{ __('Assessment form') }}</legend>

                @foreach ($rows as $index => $row)
                    <x-card wire:key="row-{{ $index }}" class="space-y-4">
                        <div class="flex items-center gap-1">
                            <h3 class="flex-1 text-lg font-bold text-ink">{{ __('Criterion :number', ['number' => $index + 1]) }}</h3>
                            @unless ($inUse)
                                <flux:button size="sm" variant="ghost" icon="arrow-up" wire:click="moveRow({{ $index }}, -1)" :aria-disabled="$loop->first ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move criterion :number up', ['number' => $index + 1])" />
                                <flux:button size="sm" variant="ghost" icon="arrow-down" wire:click="moveRow({{ $index }}, 1)" :aria-disabled="$loop->last ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move criterion :number down', ['number' => $index + 1])" />
                                <flux:button size="sm" variant="ghost" icon="trash" wire:click="removeRow({{ $index }})" wire:confirm="{{ __('Remove criterion :number?', ['number' => $index + 1]) }}" :aria-label="__('Remove criterion :number', ['number' => $index + 1])" />
                            @endunless
                        </div>

                        {{-- Leaving the field updates the table of mistakes below. --}}
                        @if ($strategy === WorkshopStrategy::Errors)
                            <flux:textarea wire:model.live.blur="rows.{{ $index }}.description" :label="__('Description')" rows="3" />
                        @else
                            <flux:textarea wire:model="rows.{{ $index }}.description" :label="__('Description')" rows="3" />
                        @endif

                        @if ($strategy === WorkshopStrategy::Accumulative)
                            <div class="grid gap-4 sm:grid-cols-2">
                                <flux:input type="number" min="0.01" step="0.01" wire:model="rows.{{ $index }}.max_points" :label="__('Best possible grade')" />
                                <flux:input type="number" min="1" max="16" wire:model="rows.{{ $index }}.weight" :label="__('Weight')" />
                            </div>
                        @elseif ($strategy === WorkshopStrategy::Errors)
                            <div class="grid gap-4 sm:grid-cols-3">
                                <flux:input wire:model="rows.{{ $index }}.no_label" :label="__('Word for the mistake')" :placeholder="__('No')" maxlength="50" />
                                <flux:input wire:model="rows.{{ $index }}.yes_label" :label="__('Word for success')" :placeholder="__('Yes')" maxlength="50" />
                                <flux:input type="number" min="1" max="16" wire:model.live.blur="rows.{{ $index }}.weight" :label="__('Weight')" />
                            </div>
                        @elseif ($strategy === WorkshopStrategy::Rubric)
                            <fieldset class="space-y-3">
                                <legend class="mb-2 font-semibold text-ink">{{ __('Levels') }}</legend>
                                @foreach ($row['levels'] as $at => $level)
                                    <div wire:key="level-{{ $index }}-{{ $at }}" class="flex flex-wrap items-start gap-3">
                                        <div class="w-24">
                                            <flux:input type="number" min="0" step="0.01" wire:model="rows.{{ $index }}.levels.{{ $at }}.points" :label="__('Points')" />
                                        </div>
                                        <div class="min-w-0 flex-1 basis-56">
                                            <flux:textarea wire:model="rows.{{ $index }}.levels.{{ $at }}.definition" :label="__('Level :number', ['number' => $at + 1])" rows="2" />
                                        </div>
                                        @unless ($inUse)
                                            <flux:button size="sm" variant="ghost" icon="trash" class="mt-7" wire:click="removeLevel({{ $index }}, {{ $at }})" :aria-label="__('Remove level :level of criterion :number', ['level' => $at + 1, 'number' => $index + 1])" />
                                        @endunless
                                    </div>
                                @endforeach
                                <flux:error name="rows.{{ $index }}.levels" :nested="false" />
                                @if (! $inUse && count($row['levels']) < 10)
                                    <flux:button size="sm" icon="plus" wire:click="addLevel({{ $index }})">{{ __('Add level') }}</flux:button>
                                @endif
                            </fieldset>
                        @endif
                    </x-card>
                @endforeach

                @if (! $inUse && count($rows) < 30)
                    <flux:button icon="plus" wire:click="addRow">{{ __('Add criterion') }}</flux:button>
                @endif

                @if ($strategy === WorkshopStrategy::Errors && $errorGrades)
                    <x-card class="space-y-4">
                        <h3 class="text-lg font-bold text-ink">{{ __('Grade for each number of mistakes') }}</h3>
                        <p class="text-muted">{{ __('No mistakes gives 100%. A statement with weight 2 counts as two mistakes.') }}</p>
                        <div class="grid gap-4 sm:grid-cols-3">
                            @foreach ($errorGrades as $count => $grade)
                                <flux:input wire:key="mistakes-{{ $count }}" type="number" min="0" max="100" step="0.01" wire:model="errorGrades.{{ $count }}" :label="trans_choice('{1}1 mistake (%)|[2,*]:count mistakes (%)', $count)" />
                            @endforeach
                        </div>
                    </x-card>
                @endif

                @unless ($inUse)
                    <div class="flex flex-wrap gap-2">
                        <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                        <flux:button :href="route('activities.show', $activity)" wire:navigate>{{ __('Back to the workshop') }}</flux:button>
                    </div>
                @endunless
            </fieldset>
        </form>
    </div>
</div>
