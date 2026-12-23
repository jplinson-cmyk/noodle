{{-- Pick a category, and whether those below it count. field: the property. categories: Bank::tree(). subLabel: null = no checkbox. --}}
<div class="space-y-2">
    @if ($live ?? false)
        <flux:select wire:model.live="{{ $field }}" :label="$label ?? __('Category')">@include('livewire.quizzes.authoring.partials.category-options')</flux:select>
    @else
        <flux:select wire:model="{{ $field }}" :label="$label ?? __('Category')">@include('livewire.quizzes.authoring.partials.category-options')</flux:select>
    @endif
    @if ($subLabel ?? null)
        <flux:checkbox wire:model.live="subcategories" :label="$subLabel" />
    @endif
</div>
