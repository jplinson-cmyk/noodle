<div>
    <x-page-header :title="__('Question categories')" :breadcrumbs="[
        ['label' => __('My courses'), 'url' => route('my.courses')],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => __('Question bank'), 'url' => route('courses.questions', $course)],
        ['label' => __('Categories'), 'url' => null],
    ]" />
    <x-course-nav :course="$course" />
    <x-tabs :label="__('Question bank')" :items="$tabs" />

    <div role="status" aria-live="polite">
        @if ($status)
            <p class="mb-4 rounded-md border border-line bg-sunk px-4 py-3">{{ $status }}</p>
        @endif
    </div>

    <ul class="mb-8 divide-y divide-line rounded-md border border-line bg-surface">
        @foreach ($categories as $category)
            <li wire:key="category-{{ $category->id }}" class="flex flex-wrap items-center gap-3 px-3 py-2">
                <div class="min-w-0 flex-1 wrap-anywhere" style="padding-inline-start: {{ min(6, $category->depth) * 1.25 }}rem">
                    <a href="{{ route('courses.questions', ['course' => $course, 'category' => $category->id]) }}" wire:navigate class="font-medium text-accent-content hover:underline">{{ $category->name }}</a>
                    <span class="text-muted">({{ $category->questions_count }}<span class="sr-only"> {{ __('questions') }}</span>)</span>
                    @if ($category->id_number) <x-badge>{{ $category->id_number }}</x-badge> @endif
                    @if ($category->info) <span class="block text-sm text-muted">{{ Str::limit(Str::squish($category->info), 160) }}</span> @endif
                </div>
                <div class="flex gap-1">
                    <flux:button size="sm" variant="ghost" icon="arrow-up" id="up-{{ $category->id }}" wire:click="move({{ $category->id }}, -1)" :aria-label="__('Move :category up', ['category' => $category->name])" />
                    <flux:button size="sm" variant="ghost" icon="arrow-down" id="down-{{ $category->id }}" wire:click="move({{ $category->id }}, 1)" :aria-label="__('Move :category down', ['category' => $category->name])" />
                    <flux:button size="sm" variant="ghost" icon="pencil-square" wire:click="edit({{ $category->id }})" :aria-label="__('Edit :category', ['category' => $category->name])" />
                    @if ($categories->count() > 1)
                        <flux:button size="sm" variant="ghost" icon="trash" wire:click="askDelete({{ $category->id }})" :aria-label="__('Delete :category', ['category' => $category->name])" />
                    @endif
                </div>
            </li>
        @endforeach
    </ul>

    <form wire:submit="save" class="max-w-2xl space-y-4">
        <h2 class="text-2xl font-bold">{{ $editing ? __('Edit category') : __('Add category') }}</h2>
        <flux:select wire:model="parent_id" :label="__('Parent category')">
            <option value="">{{ __('Top') }}</option>
            @include('livewire.quizzes.authoring.partials.category-options', ['categories' => $parents])
        </flux:select>
        <flux:input id="category-name" wire:model="name" maxlength="200" :label="__('Name')" required />
        <x-markdown-editor wire:model="info" :label="__('Category information')" rows="4" />
        <flux:input wire:model="id_number" maxlength="100" class="max-w-xs" :label="__('ID number')" />
        <div class="flex gap-2">
            <flux:button type="submit" variant="primary">{{ $editing ? __('Save changes') : __('Add category') }}</flux:button>
            @if ($editing)
                <flux:button wire:click="cancel">{{ __('Cancel') }}</flux:button>
            @endif
        </div>
    </form>

    <flux:modal name="delete-category" class="w-full max-w-lg">
        @if ($doomed)
            <form wire:submit="delete" class="space-y-4">
                <flux:heading level="2" size="lg">{{ __('Delete :category?', ['category' => $doomed->name]) }}</flux:heading>
                <p>{{ __('Its questions, and random questions that draw from it, move to another category. Its subcategories move up one level.') }}</p>
                <flux:select wire:model="target" :label="__('Move questions to')">
                    <option value="">{{ __('Choose a category') }}</option>
                    @include('livewire.quizzes.authoring.partials.category-options', ['categories' => $categories->where('id', '!=', $doomed->id)])
                </flux:select>
                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="danger">{{ __('Move questions and delete') }}</flux:button>
                </div>
            </form>
        @endif
    </flux:modal>
</div>
