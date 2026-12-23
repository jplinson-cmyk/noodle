<div>
    <x-page-header :title="__('Add a new course')" :breadcrumbs="[['label' => __('Courses'), 'url' => route('courses.index')], ['label' => __('Add a new course'), 'url' => null]]" />

    @if ($categories === [])
        <x-empty-state icon="folder" :title="__('Add a category first')">
            {{ __('Every course belongs to a category, and there are none yet.') }}
            <x-slot:actions>
                <flux:button variant="primary" :href="route('admin.categories')" wire:navigate>{{ __('Go to categories') }}</flux:button>
            </x-slot:actions>
        </x-empty-state>
    @else
        <form wire:submit="save">
            @include('livewire.courses.fields')

            <x-sticky-footer>
                <div class="flex flex-wrap gap-2">
                    <flux:button variant="primary" type="submit">{{ __('Create course') }}</flux:button>
                    <flux:button :href="route('courses.index')" wire:navigate>{{ __('Cancel') }}</flux:button>
                </div>
            </x-sticky-footer>
        </form>
    @endif
</div>
