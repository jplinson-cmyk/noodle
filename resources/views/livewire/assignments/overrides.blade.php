@php
    $forUsers = $for === 'user';
    $own = fn (?string $value) => __('The assignment: :value', ['value' => $value ?? __('no date')]);
    $labels = ['opens_at' => __('Allow submissions from'), 'due_at' => __('Due date'), 'closes_at' => __('Cut-off date')];
@endphp

<div class="space-y-6">
    @include('livewire.activities.header', ['heading' => __('Overrides')])

    <div class="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="{{ __('Kind of override') }}" class="flex flex-1 gap-1">
            <button type="button" wire:click="$set('for', 'user')" aria-pressed="{{ $forUsers ? 'true' : 'false' }}" @class(['pill', 'is-current' => $forUsers])>{{ __('User overrides') }}</button>
            <button type="button" wire:click="$set('for', 'group')" aria-pressed="{{ $forUsers ? 'false' : 'true' }}" @class(['pill', 'is-current' => ! $forUsers])>{{ __('Group overrides') }}</button>
        </div>
        <flux:button variant="primary" wire:click="add" :disabled="$people->isEmpty()">{{ $forUsers ? __('Add user override') : __('Add group override') }}</flux:button>
    </div>

    @if ($overrides->isEmpty())
        <x-empty-state icon="adjustments-horizontal" :title="$forUsers ? __('No user overrides yet') : __('No group overrides yet')">
            {{ $forUsers ? __('Give one student other dates or more attempts.') : ($people->isEmpty() ? __('This course has no groups.') : __('Give a whole group other dates or more attempts.')) }}
        </x-empty-state>
    @else
        <x-table :aria-label="$forUsers ? __('User overrides') : __('Group overrides')">
            <x-slot:head>
                <th scope="col">{{ $forUsers ? __('User') : __('Group') }}</th>
                @foreach ($labels as $label)
                    <th scope="col">{{ $label }}</th>
                @endforeach
                <th scope="col">{{ __('Maximum attempts') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($overrides as $override)
                @php($name = ($override->user ?? $override->group)->name)
                <tr wire:key="override-{{ $override->id }}">
                    <th scope="row">{{ $name }}</th>
                    @foreach ($labels as $column => $label)
                        <td>@if ($override->{$column})<x-datetime :value="$override->{$column}" />@else<span class="text-muted">{{ __('As the assignment') }}</span>@endif</td>
                    @endforeach
                    <td>{{ $override->max_attempts ?? __('As the assignment') }}</td>
                    <td class="whitespace-nowrap">
                        <flux:button size="sm" variant="ghost" icon="pencil" wire:click="edit({{ $override->id }})" :aria-label="__('Edit the override for :name', ['name' => $name])" />
                        <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $override->id }})" wire:confirm="{{ __('Delete this override? The dates of the assignment apply again.') }}" :aria-label="__('Delete the override for :name', ['name' => $name])" />
                    </td>
                </tr>
            @endforeach
        </x-table>
    @endif

    <flux:modal name="override" class="w-full max-w-2xl">
        <form wire:submit="save" class="space-y-5">
            <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ $current ? __('Edit override') : ($forUsers ? __('Add user override') : __('Add group override')) }}</h2>
            <p class="text-muted">{{ __('Leave a field empty to keep the setting of the assignment.') }}</p>

            @if ($current)
                <p><strong>{{ $forUsers ? __('User') : __('Group') }}:</strong> {{ ($current->user ?? $current->group)->name }}</p>
                <flux:error name="who" />
            @else
                <flux:select wire:model="who" :label="$forUsers ? __('User') : __('Group')">
                    <option value="">{{ __('Choose...') }}</option>
                    @foreach ($people as $id => $name)
                        <option value="{{ $id }}">{{ $name }}</option>
                    @endforeach
                </flux:select>
            @endif

            <div class="grid gap-5 sm:grid-cols-2">
                @foreach (['opens_at' => 'opensAt', 'due_at' => 'dueAt', 'closes_at' => 'closesAt'] as $column => $field)
                    <x-datetime-input wire:key="field-{{ $field }}" wire:model="{{ $field }}" :label="$labels[$column]" :description:trailing="$own(\App\Support\LocalTime::display($activity->{$column}))" />
                @endforeach
                <flux:input type="number" min="1" max="30" wire:model="attempts" :label="__('Maximum attempts')" :description:trailing="$own((string) ($activity->assignment->max_attempts ?? __('unlimited')))" />
            </div>

            <div class="flex flex-wrap justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
