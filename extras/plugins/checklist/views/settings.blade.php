@use('Addons\Checklist\Checklists')
@use('Addons\Checklist\ChecklistType')
@use('App\Enums\CompletionRule')
@php
    $linkable = Checklists::linkable($course, $activity, $settings['items']);
    $removed = $activity ? Checklists::removed($activity, $settings['items']) : collect();
@endphp

<x-form-section :title="__('Items')" open>
    <flux:text>{{ __('Write one thing to do in each row. Leave a row empty to skip it.') }}</flux:text>

    <div data-stacked class="space-y-4" x-data="{
        blank: @js(ChecklistType::EMPTY_ROW),
        async put(rows, focus) {
            await $wire.set('settings.items', rows);
            $nextTick(() => document.getElementById(focus)?.focus());
        },
        move(from, to, button) {
            const rows = [...$wire.settings.items];

            if (to >= 0 && to < rows.length) {
                rows.splice(to, 0, rows.splice(from, 1)[0]);
                this.put(rows, `item-${button}-${to}`);
            }
        },
    }">
        @foreach ($settings['items'] as $index => $item)
            <div role="group" aria-labelledby="item-{{ $index }}" class="space-y-3 rounded-md border border-line p-4" wire:key="item-{{ $index }}">
                <div class="flex items-center gap-1">
                    <p id="item-{{ $index }}" class="flex-1 font-semibold">{{ __('Item :number', ['number' => $index + 1]) }}</p>
                    <flux:button size="sm" variant="ghost" icon="arrow-up" id="item-up-{{ $index }}" x-on:click="move({{ $index }}, {{ $index - 1 }}, 'up')" :aria-disabled="$loop->first ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move item :number up', ['number' => $index + 1])" />
                    <flux:button size="sm" variant="ghost" icon="arrow-down" id="item-down-{{ $index }}" x-on:click="move({{ $index }}, {{ $index + 1 }}, 'down')" :aria-disabled="$loop->last ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move item :number down', ['number' => $index + 1])" />
                    <flux:button size="sm" variant="ghost" icon="trash" x-on:click="put($wire.settings.items.filter((row, at) => at !== {{ $index }}), 'item-text-{{ max(0, $index - 1) }}')" :aria-label="__('Take out item :number', ['number' => $index + 1])" />
                </div>
                <flux:input id="item-text-{{ $index }}" wire:model="settings.items.{{ $index }}.text" :label="__('Text')" maxlength="500" />
                <div class="grid gap-3 sm:grid-cols-3">
                    <flux:select wire:model="settings.items.{{ $index }}.kind" :label="__('Kind')">
                        <flux:select.option value="must">{{ __('Must do') }}</flux:select.option>
                        <flux:select.option value="may">{{ __('May do, optional') }}</flux:select.option>
                        <flux:select.option value="heading">{{ __('Heading') }}</flux:select.option>
                    </flux:select>
                    <div x-show="$wire.settings.items[{{ $index }}]?.kind !== 'heading'">
                        <x-datetime-input wire:model="settings.items.{{ $index }}.due_at" :label="__('To be done by')" />
                    </div>
                    <div x-show="$wire.settings.items[{{ $index }}]?.kind !== 'heading'">
                        <flux:select wire:model="settings.items.{{ $index }}.linked_activity_id" :label="__('Ticks itself after')">
                            <flux:select.option value="">{{ __('Nothing, people tick it') }}</flux:select.option>
                            @foreach ($linkable as $choice)
                                <flux:select.option :value="$choice->id">{{ $choice->completion_rule === CompletionRule::None ? __(':title (has no completion, so people tick it)', ['title' => $choice->title]) : $choice->title }}</flux:select.option>
                            @endforeach
                        </flux:select>
                    </div>
                </div>
            </div>
        @endforeach

        @if (count($settings['items']) < ChecklistType::MAX)
            <flux:button size="sm" icon="plus" x-on:click="put([...$wire.settings.items, ...Array.from({ length: 3 }, () => ({ ...blank }))].slice(0, {{ ChecklistType::MAX }}), 'item-text-{{ count($settings['items']) }}')">{{ __('Add 3 more items') }}</flux:button>
        @endif
    </div>

    @if ($linkable->isEmpty())
        <flux:text>{{ __('An item can tick itself when a student finishes another activity. For that, choose under "Activity completion" of the other activity when it is finished.') }}</flux:text>
    @endif

    @error('settings.items')
        <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
    @enderror

    @if ($removed->isNotEmpty())
        <x-alert tone="warning" role="alert">
            {{ $errors->first('settings.removed') ?: __('People have ticked items that you took out. Say below that they can go, or leave this page without saving to keep them.') }}
        </x-alert>
        @foreach ($removed as $item)
            @php $question = trans_choice('Delete ":item" and the tick of :count person|Delete ":item" and the ticks of :count people', $item->ticks_count, ['item' => $item->text]); @endphp
            <flux:field variant="inline" wire:key="removed-{{ $item->id }}">
                <flux:checkbox wire:model="settings.removed" :value="(string) $item->id" />
                <flux:label>{{ $question }}</flux:label>
            </flux:field>
        @endforeach
    @endif
</x-form-section>

<x-form-section :title="__('Who ticks')" open>
    <flux:select wire:model="settings.who_ticks" :label="__('Who ticks the items')">
        <flux:select.option value="student">{{ __('The student') }}</flux:select.option>
        <flux:select.option value="teacher">{{ __('The teacher, and the student only reads') }}</flux:select.option>
        <flux:select.option value="both">{{ __('Both, each their own tick, and the one of the teacher counts') }}</flux:select.option>
    </flux:select>
</x-form-section>
