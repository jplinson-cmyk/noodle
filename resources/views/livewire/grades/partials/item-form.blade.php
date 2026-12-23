{{-- The "Grade item" dialog of EditsGradeItems. $editedItem is null while adding. --}}
@use('App\Grades\Scales')

<flux:modal name="grade-item" class="w-full max-w-2xl">
    <form wire:submit="saveItem" class="space-y-6">
        <flux:heading level="2" size="lg">{{ $editedItem ? __('Edit grade item') : __('Add grade item') }}</flux:heading>

        @if ($editedItem?->activity_id)
            <p class="text-sm text-muted">{{ __(':item. Its name and grade type come from the activity.', ['item' => $editedItem->displayTitle()]) }}</p>
        @else
            <flux:input wire:model="title" maxlength="200" required :label="__('Item name')" />
            <flux:select wire:model.live="type" :label="__('Grade type')">
                <option value="value">{{ __('Value') }}</option>
                <option value="scale">{{ __('Scale') }}</option>
                <option value="text">{{ __('Text (feedback only)') }}</option>
                <option value="none">{{ __('None') }}</option>
            </flux:select>
            @if ($type === 'scale')
                <flux:select wire:model="scale_id" required :label="__('Scale')">
                    <option value="">{{ __('Choose a scale') }}</option>
                    @foreach (App\Models\Scale::for($course)->get() as $scale)
                        <option value="{{ $scale->id }}">{{ $scale->name }}: {{ implode(', ', $scale->words) }}</option>
                    @endforeach
                </flux:select>
            @endif
        @endif

        <flux:textarea wire:model="info" rows="2" maxlength="2000" :label="__('Item info')" :description="__('A note for the people who mark. Students do not see it.')" />

        @if ($type !== 'scale')
            <div class="grid gap-6 sm:grid-cols-2">
                <flux:input wire:model="max_points" inputmode="decimal" required :label="__('Maximum grade')" />
                @if ($type === 'value' && ! $editedItem?->activity_id)
                    <flux:input wire:model="min_points" inputmode="decimal" :label="__('Minimum grade')" />
                @endif
            </div>
        @endif
        <flux:input wire:model="pass_points" inputmode="decimal" :label="__('Grade to pass')" :description="__('Optional.')" />

        <flux:select wire:model="category_id" :label="__('Category')">
            <option value="">{{ __('Directly in the course') }}</option>
            @foreach ($tree->options() as $id => $name)
                <option value="{{ $id }}">{{ $name }}</option>
            @endforeach
        </flux:select>
        <flux:input wire:model="weight" inputmode="decimal" :label="__('Weight')" :description="__('Leave empty to work it out from the maximum grade. 0 means it does not count.')" />
        <flux:checkbox wire:model="extra_credit" :label="__('Extra credit')" :description="__('Adds to the category total, but nobody loses anything without it.')" />

        <x-form-section :title="__('Display, hiding and locking')">
            <div class="space-y-6 pb-4">
                <flux:select wire:model="display" :label="__('Show grades as')">
                    <option value="">{{ __('Course default') }}</option>
                    @foreach (Scales::displays() as $key => $label)
                        <option value="{{ $key }}">{{ $label }}</option>
                    @endforeach
                </flux:select>
                <flux:select wire:model="decimals" :label="__('Decimal places')">
                    <option value="">{{ __('Course default') }}</option>
                    @foreach (range(0, 5) as $number)
                        <option value="{{ $number }}">{{ $number }}</option>
                    @endforeach
                </flux:select>
                <flux:input wire:model="id_number" maxlength="100" :label="__('ID number')" :description="__('Optional. Helps match this item to other systems.')" />

                <flux:checkbox wire:model.live="is_visible" :label="__('Released: students can see their marks')" />
                @unless ($is_visible)
                    <x-datetime-input wire:model="hidden_until" :label="__('Hidden until')" />
                @endunless
                <flux:checkbox wire:model="is_locked" :label="__('Locked: nobody can change the grades')" />
                <x-datetime-input wire:model="lock_after" :label="__('Lock after')" />
            </div>
        </x-form-section>

        <div class="flex justify-end">
            <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
        </div>
    </form>
</flux:modal>
