<div class="space-y-4">
    @include('livewire.grades.partials.header')

    <div class="flex flex-wrap items-center justify-between gap-3">
        @if ($staff)
            @include('livewire.grades.partials.menu')
        @else
            <h2 class="text-2xl font-bold">{{ $heading }}</h2>
        @endif
        @if ($manages)
            <flux:button variant="primary" icon="plus" wire:click="newOutcome">{{ __('Add outcome') }}</flux:button>
        @endif
    </div>

    @if ($outcomes->isEmpty())
        <x-empty-state icon="light-bulb" :title="__('No learning outcomes yet')">
            {{ $manages ? __('Describe what students can do after this course, then link the activities where they practise it.') : __('Your teacher has not added any.') }}
        </x-empty-state>
    @else
        <x-table :aria-label="__('Learning outcomes')">
            <x-slot:head>
                <th scope="col">{{ __('Outcome') }}</th>
                <th scope="col">{{ __('Scale') }}</th>
                <th scope="col">{{ __('Activities') }}</th>
                @if ($manages)<th scope="col">{{ __('Actions') }}</th>@endif
            </x-slot:head>
            @foreach ($outcomes as $outcome)
                <tr wire:key="outcome-{{ $outcome->id }}" class="align-top">
                    <th scope="row" class="min-w-56">
                        <span class="font-bold">{{ $outcome->short_name }}</span>
                        <span class="block">{{ $outcome->name }}</span>
                        @if ($outcome->description)<x-markdown :text="$outcome->description" class="text-sm" />@endif
                    </th>
                    <td>{{ $outcome->scale?->name ?? __('None') }}</td>
                    <td>
                        @forelse ($outcome->activities as $activity)
                            <a href="{{ route('activities.show', $activity) }}" wire:navigate class="flex items-center gap-2 rounded-sm py-1 text-accent-content hover:underline">
                                <x-activity-icon :type="$activity->type" :size="24" />{{ $activity->title }}
                            </a>
                        @empty
                            <span class="text-muted">{{ __('None') }}</span>
                        @endforelse
                    </td>
                    @if ($manages)
                        <td class="whitespace-nowrap">
                            <flux:button size="sm" variant="ghost" icon="pencil-square" wire:click="editOutcome({{ $outcome->id }})" :aria-label="__('Edit :name', ['name' => $outcome->short_name])" />
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="deleteOutcome({{ $outcome->id }})" wire:confirm="{{ __('Delete the outcome :name?', ['name' => $outcome->short_name]) }}" :aria-label="__('Delete :name', ['name' => $outcome->short_name])" />
                        </td>
                    @endif
                </tr>
            @endforeach
        </x-table>
    @endif

    @if ($manages)
        <flux:modal name="outcome" class="w-full max-w-xl">
            <form wire:submit="save" class="space-y-6">
                <flux:heading level="2" size="lg">{{ $outcomeId ? __('Edit outcome') : __('Add outcome') }}</flux:heading>
                <flux:input wire:model="name" maxlength="200" required :label="__('Full name')" />
                <flux:input wire:model="short_name" maxlength="60" required :label="__('Short name')" />
                <x-markdown-editor wire:model="description" rows="3" :label="__('Description')" />
                <flux:select wire:model="scale_id" :label="__('Scale')" :description="__('Optional.')">
                    <option value="">{{ __('None') }}</option>
                    @foreach ($scales as $scale)
                        <option value="{{ $scale->id }}">{{ $scale->name }}</option>
                    @endforeach
                </flux:select>
                @if ($activities->isNotEmpty())
                    <fieldset>
                        <legend class="mb-2">{{ __('Activities') }}</legend>
                        <div class="max-h-60 space-y-2 overflow-y-auto rounded-md border border-line p-3">
                            @foreach ($activities as $activity)
                                <flux:checkbox wire:model="linked" value="{{ $activity->id }}" :label="$activity->title" />
                            @endforeach
                        </div>
                    </fieldset>
                @endif
                <div class="flex justify-end"><flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button></div>
            </form>
        </flux:modal>
    @endif
</div>
