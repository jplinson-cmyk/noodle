{{-- Add or edit one item. Uses the state of the EditQuestions component. --}}
<x-card x-data x-init="$nextTick(() => $el.querySelector('textarea, select')?.focus())" role="region" :aria-label="$types[$type]">
    <form wire:submit="save" class="space-y-6">
        <h3 class="text-xl/6 font-bold">{{ $types[$type] }}</h3>

        <x-markdown-editor wire:model="prompt" rows="3" :label="match ($type) { 'label' => __('Text'), 'information' => __('Text (optional)'), default => __('Question') }" />

        @if ($type === 'information')
            <flux:select wire:model="shows" :label="__('Information to show')">
                <option value="date">{{ __('Date of the response') }}</option>
                <option value="course">{{ __('Course') }}</option>
                <option value="category">{{ __('Course category') }}</option>
            </flux:select>
        @endif

        @if (in_array($type, ['choice', 'rated'], true))
            <flux:select wire:model="style" :label="__('Kind of question')">
                <option value="radio">{{ __('One answer') }}</option>
                @if ($type === 'choice')
                    <option value="checkbox">{{ __('Several answers') }}</option>
                @endif
                <option value="dropdown">{{ __('One answer from a dropdown list') }}</option>
            </flux:select>
            <flux:checkbox wire:model="horizontal" :label="__('Show the options side by side')" />

            <fieldset class="space-y-3">
                <legend class="text-sm font-medium">{{ __('Options') }}</legend>
                @foreach ($choices as $i => $choice)
                    <div wire:key="choice-{{ $choice['id'] }}">
                        <div class="flex items-center gap-2">
                            @if ($type === 'rated')
                                <div class="w-20 shrink-0"><flux:input wire:model="choices.{{ $i }}.value" inputmode="decimal" :aria-label="__('Number for option :n', ['n' => $i + 1])" /></div>
                            @endif
                            <flux:input wire:model="choices.{{ $i }}.text" maxlength="500" :aria-label="__('Option :n', ['n' => $i + 1])" />
                            <flux:button size="sm" variant="ghost" icon="x-mark" wire:click="removeChoice({{ Js::from($choice['id']) }})" :disabled="count($choices) <= 2" :aria-label="__('Remove option :n', ['n' => $i + 1])" />
                        </div>
                        <flux:error name="choices.{{ $i }}.text" />
                        <flux:error name="choices.{{ $i }}.value" />
                    </div>
                @endforeach
                <flux:error name="choices" :deep="false" />
                @if (count($choices) < 30)
                    <flux:button size="sm" icon="plus" wire:click="addChoice">{{ __('Add option') }}</flux:button>
                @endif
            </fieldset>
        @elseif ($type === 'numeric')
            <div class="grid gap-6 sm:grid-cols-2">
                <flux:input wire:model="min" inputmode="decimal" :label="__('Lowest number (optional)')" />
                <flux:input wire:model="max" inputmode="decimal" :label="__('Highest number (optional)')" />
            </div>
        @elseif ($type === 'short_text')
            <flux:input wire:model="maxLength" type="number" min="1" max="255" class="max-w-40" :label="__('Most characters')" />
        @endif

        @if (in_array($type, App\Feedback\Questions::ASKED, true))
            <flux:checkbox wire:model="required" :label="__('Required')" />
            <flux:input wire:model="label" maxlength="50" :label="__('Label (optional)')" :description="__('A short name for this question in reports and exports.')" />
        @endif

        <div class="flex gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            <flux:button wire:click="close">{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</x-card>
