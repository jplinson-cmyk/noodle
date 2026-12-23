<div class="space-y-4">
    @if ($course)
        @include('livewire.grades.partials.header')
        <div class="flex flex-wrap items-center justify-between gap-3">
            @include('livewire.grades.partials.menu')
            <flux:button variant="primary" icon="plus" wire:click="newScale">{{ __('Add a scale') }}</flux:button>
        </div>
    @else
        <x-page-header :title="__('Scales')" :breadcrumbs="[['label' => __('Site administration'), 'url' => route('admin.index')], ['label' => __('Grades'), 'url' => route('admin.index', ['tab' => 'grades'])], ['label' => __('Scales'), 'url' => null]]">
            <x-slot:actions>
                <flux:button variant="primary" icon="plus" wire:click="newScale">{{ __('Add a scale') }}</flux:button>
            </x-slot:actions>
            {{ __('Every course can use these scales.') }}
        </x-page-header>
    @endif

    @foreach (($course ? [__('Scales of this course') => $own, __('Site scales') => $shared] : [__('Site scales') => $own]) as $caption => $scales)
        @php($mine = $loop->first)
        <section class="space-y-3">
            <h3 class="text-xl font-bold">{{ $caption }}</h3>
            @if ($scales->isEmpty())
                <p class="text-muted">{{ __('None yet.') }}</p>
            @else
                <x-table :aria-label="$caption">
                    <x-slot:head>
                        <th scope="col">{{ __('Scale') }}</th>
                        <th scope="col">{{ __('Words, lowest first') }}</th>
                        @if ($mine)<th scope="col">{{ __('Actions') }}</th>@endif
                    </x-slot:head>
                    @foreach ($scales as $scale)
                        <tr wire:key="scale-{{ $scale->id }}">
                            <th scope="row">
                                {{ $scale->name }}
                                @if ($scale->description)<span class="block text-sm text-muted">{{ $scale->description }}</span>@endif
                            </th>
                            <td>{{ implode(', ', $scale->words) }}</td>
                            @if ($mine)
                                <td class="whitespace-nowrap">
                                    <flux:button size="sm" variant="ghost" icon="pencil-square" wire:click="editScale({{ $scale->id }})" :aria-label="__('Edit :name', ['name' => $scale->name])" />
                                    <flux:button size="sm" variant="ghost" icon="trash" wire:click="deleteScale({{ $scale->id }})" wire:confirm="{{ __('Delete the scale :name?', ['name' => $scale->name]) }}" :aria-label="__('Delete :name', ['name' => $scale->name])" />
                                </td>
                            @endif
                        </tr>
                    @endforeach
                </x-table>
            @endif
        </section>
    @endforeach

    <flux:modal name="scale" class="w-full max-w-xl">
        <form wire:submit="save" class="space-y-6">
            <flux:heading level="2" size="lg">{{ $scaleId ? __('Edit scale') : __('Add a scale') }}</flux:heading>
            <flux:input wire:model="name" maxlength="150" required :label="__('Name')" />
            <flux:textarea wire:model="words" rows="5" required :label="__('Words')" :description="__('One on each line, from lowest to highest.')" />
            <flux:textarea wire:model="description" rows="2" :label="__('Description')" />
            <div class="flex justify-end"><flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button></div>
        </form>
    </flux:modal>
</div>
