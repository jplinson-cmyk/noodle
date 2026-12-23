<div class="space-y-4">
    @include('livewire.groups.header', ['title' => __('Add or remove members: :name', ['name' => $group->name])])

    <div class="grid items-start gap-6 md:grid-cols-[1fr_auto_1fr]">
        @include('livewire.groups.member-list', ['heading' => __('Group members'), 'find' => 'findMembers', 'model' => 'leaving', 'people' => $members, 'empty' => __('Nobody is in this group.')])

        <div class="flex justify-center gap-2 md:mt-24 md:flex-col">
            <flux:button wire:click="add" icon="arrow-left">{{ __('Add') }}</flux:button>
            <flux:button wire:click="drop" icon:trailing="arrow-right">{{ __('Remove') }}</flux:button>
        </div>

        @include('livewire.groups.member-list', ['heading' => __('Potential members'), 'find' => 'findPotential', 'model' => 'joining', 'people' => $potential, 'empty' => __('Everyone found is in this group.')])
    </div>

    <flux:button :href="route('courses.groups', ['course' => $course, 'chosen' => $group->id])" wire:navigate>{{ __('Back to groups') }}</flux:button>
</div>
