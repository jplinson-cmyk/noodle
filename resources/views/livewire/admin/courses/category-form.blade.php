<div>
    <x-page-header :title="$category ? __('Edit category') : __('Add a category')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Courses'), 'url' => route('admin.index', ['tab' => 'courses'])],
        ['label' => __('Manage courses and categories'), 'url' => route('admin.courses')],
        ['label' => $category?->name ?? __('Add a category'), 'url' => null],
    ]" />

    <x-card class="max-w-3xl">
        <form wire:submit="save" class="space-y-6">
            <flux:select wire:model="parent" :label="__('Parent category')">
                <option value="">{{ __('Top') }}</option>
                @foreach ($parents as $id => $name)
                    <option value="{{ $id }}">{{ $name }}</option>
                @endforeach
            </flux:select>
            <flux:input wire:model="name" :label="__('Category name')" required maxlength="150" />
            <flux:input wire:model="idnumber" :label="__('Category ID number')" :description="__('Optional. A code your own systems use. Students do not see it.')" maxlength="100" />
            <x-markdown-editor :label="__('Description')" wire:model="description" />
            <div class="flex gap-3">
                <flux:button type="submit" variant="primary">{{ $category ? __('Save changes') : __('Create category') }}</flux:button>
                <flux:button :href="route('admin.courses')" wire:navigate>{{ __('Cancel') }}</flux:button>
            </div>
        </form>
    </x-card>
</div>
