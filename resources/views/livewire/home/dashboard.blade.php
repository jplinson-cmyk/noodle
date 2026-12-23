<div>
    <x-page-header :title="__('Dashboard')">
        @if ($editMode)
            <x-slot:actions>
                <flux:modal.trigger name="reset-dashboard"><flux:button>{{ __('Reset page to default') }}</flux:button></flux:modal.trigger>
            </x-slot:actions>
        @endif
    </x-page-header>

    <p class="mb-4 text-xl font-bold wrap-anywhere">{{ __('Hi, :name!', ['name' => auth()->user()->name]) }}</p>

    @if ($editMode)
        <flux:modal.trigger name="add-block">
            <flux:button icon="plus" class="mb-4 w-full border-dashed!">{{ __('Add a block') }}</flux:button>
        </flux:modal.trigger>
    @endif

    @include('livewire.home.region')

    <flux:modal name="add-block" class="w-full max-w-md" :aria-label="__('Add a block')">
        <h2 class="mb-4 pe-8 text-xl font-bold">{{ __('Add a block') }}</h2>
        <ul class="flex flex-col divide-y divide-line">
            @foreach ($available as $type)
                <li><button type="button" wire:click="addBlock('{{ $type }}')" class="w-full cursor-pointer rounded-sm px-2 py-2.5 text-start text-accent-content hover:bg-accent-soft">{{ $types[$type] }}</button></li>
            @endforeach
        </ul>
    </flux:modal>

    <flux:modal name="reset-dashboard" class="max-w-md" :aria-label="__('Reset page to default')">
        <h2 class="pe-8 text-xl font-bold">{{ __('Reset page to default') }}</h2>
        <p class="my-4">{{ __('Your blocks go back to the standard set. Text blocks you wrote are deleted.') }}</p>
        <div class="flex justify-end gap-2">
            <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
            <flux:button variant="danger" wire:click="resetLayout">{{ __('Reset') }}</flux:button>
        </div>
    </flux:modal>

    <livewire:calendar.event-form />
</div>
