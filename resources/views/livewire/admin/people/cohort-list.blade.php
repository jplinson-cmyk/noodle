<div>
    <x-page-header :title="__('Cohorts')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Cohorts'), 'url' => null],
    ]">
        {{ __('Groups of people across the whole site, such as a year group. Use one to find or enrol them together.') }}
        <x-slot:actions><flux:button variant="primary" icon="plus" wire:click="open">{{ __('Add new cohort') }}</flux:button></x-slot:actions>
    </x-page-header>

    <flux:input class="mb-4 max-w-sm" type="search" wire:model.live.debounce.300ms="search" :label="__('Search by name or ID')" />

    @if ($cohorts->isEmpty())
        <x-empty-state icon="user-group" :title="$search === '' ? __('No cohorts yet') : __('No cohort matches')" />
    @else
        <x-table :aria-label="__('Cohorts')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col" class="max-sm:hidden">{{ __('Cohort ID') }}</th>
                <th scope="col">{{ __('Size') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($cohorts as $cohort)
                <tr wire:key="cohort-{{ $cohort->id }}">
                    <th scope="row">
                        <flux:link :href="route('admin.cohorts.members', $cohort)" wire:navigate>{{ $cohort->name }}</flux:link>
                        @unless ($cohort->visible)<x-badge>{{ __('Hidden from teachers') }}</x-badge>@endunless
                        @if ($cohort->description)<span class="block text-sm font-normal text-muted">{{ $cohort->description }}</span>@endif
                    </th>
                    <td class="max-sm:hidden">{{ $cohort->code }}</td>
                    <td>{{ $cohort->members_count }}</td>
                    <td class="whitespace-nowrap">
                        <flux:button size="sm" variant="ghost" icon="user-plus" :href="route('admin.cohorts.members', $cohort)" wire:navigate :aria-label="__('Members of :name', ['name' => $cohort->name])" />
                        <flux:button size="sm" variant="ghost" icon="pencil-square" wire:click="open({{ $cohort->id }})" :aria-label="__('Edit :name', ['name' => $cohort->name])" />
                        <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $cohort->id }})" wire:confirm="{{ __('Delete :name? The people keep their accounts and courses.', ['name' => $cohort->name]) }}" :aria-label="__('Delete :name', ['name' => $cohort->name])" />
                    </td>
                </tr>
            @endforeach
        </x-table>
        <flux:pagination :paginator="$cohorts" class="mt-4" />
    @endif

    <flux:modal name="cohort" class="w-full max-w-lg" :aria-label="__('Cohort')">
        <form wire:submit="save" class="flex flex-col gap-4">
            <h2 class="text-lg font-bold">{{ $editing ? __('Edit cohort') : __('Add new cohort') }}</h2>
            <flux:input wire:model="name" :label="__('Name')" required maxlength="100" />
            <flux:input wire:model="code" :label="__('Cohort ID')" :description="__('Optional. Your own short code, such as Y10-2026.')" maxlength="100" />
            <flux:textarea wire:model="description" :label="__('Description')" rows="3" maxlength="5000" />
            <flux:checkbox wire:model="visible" :label="__('Teachers can see this cohort')" />
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
