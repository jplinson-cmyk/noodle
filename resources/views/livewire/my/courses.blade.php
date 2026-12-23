<div>
    <x-page-header :title="__('My courses')">
        <x-slot:actions>
            @can('create', \App\Models\Course::class)
                <flux:button :href="route('courses.create')" variant="primary" wire:navigate>{{ __('Create a course') }}</flux:button>
            @endcan
            <flux:button :href="route('courses.index')" wire:navigate>{{ __('All courses') }}</flux:button>
        </x-slot:actions>
    </x-page-header>
    <livewire:home.course-overview />
</div>
