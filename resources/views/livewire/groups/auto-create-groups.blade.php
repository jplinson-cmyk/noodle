<div class="space-y-4">
    @include('livewire.groups.header', ['title' => __('Auto-create groups')])

    <form wire:submit="preview" class="space-y-4">
        <x-form-section :title="__('General')" open>
            <flux:input wire:model="scheme" :label="__('Naming scheme')" :description="__('@ becomes a letter (Group A, Group B). # becomes a number (Group 1, Group 2).')" maxlength="140" required />
            <flux:select wire:model.live="by" :label="__('Auto create based on')">
                <option value="groups">{{ __('Number of groups') }}</option>
                <option value="members">{{ __('Members per group') }}</option>
            </flux:select>
            <flux:input type="number" min="1" max="500" wire:model="count" :label="$by === 'groups' ? __('Number of groups') : __('Members per group')" required />
        </x-form-section>

        <x-form-section :title="__('Group members')" open>
            <flux:select wire:model="role" :label="__('Select members with role')">
                <option value="">{{ __('Everyone') }}</option>
                @foreach ($roles as $option)
                    <option value="{{ $option->value }}">{{ $option->label() }}</option>
                @endforeach
            </flux:select>
            <flux:select wire:model="order" :label="__('Allocate members')">
                <option value="random">{{ __('Randomly') }}</option>
                <option value="first_name">{{ __('Alphabetically by first name') }}</option>
                <option value="last_name">{{ __('Alphabetically by last name') }}</option>
            </flux:select>
            @if ($by === 'members')
                <flux:checkbox wire:model="preventSmall" :label="__('Prevent last small group')" :description="__('A last group with less than 70% of the people is spread over the others.')" />
            @endif
            <flux:checkbox wire:model="skipGrouped" :label="__('Leave out people who are in a group already')" />
        </x-form-section>

        <x-form-section :title="__('Grouping')" open>
            <flux:select wire:model.live="grouping" :label="__('Grouping of auto-created groups')">
                <option value="">{{ __('No grouping') }}</option>
                <option value="new">{{ __('New grouping') }}</option>
                @foreach ($groupings as $option)
                    <option value="{{ $option->id }}">{{ $option->name }}</option>
                @endforeach
            </flux:select>
            @if ($grouping === 'new')
                <flux:input wire:model="groupingName" :label="__('Grouping name')" maxlength="150" required />
            @endif
        </x-form-section>

        @if ($plan)
            <section aria-label="{{ __('Preview') }}" class="space-y-3">
                <h2 class="text-xl font-bold">{{ __('Preview') }}</h2>
                <x-table :aria-label="__('Preview')">
                    <x-slot:head>
                        <th scope="col">{{ __('Groups (:count)', ['count' => count($plan)]) }}</th>
                        <th scope="col">{{ __('Group members') }}</th>
                        <th scope="col">{{ __('User count') }}</th>
                    </x-slot:head>
                    @foreach ($plan as $group)
                        <tr wire:key="plan-{{ $loop->index }}">
                            <th scope="row">{{ $group['name'] }}</th>
                            <td>{{ implode(', ', array_column($group['people'], 'name')) }}</td>
                            <td>{{ count($group['people']) }}</td>
                        </tr>
                    @endforeach
                </x-table>
            </section>
        @endif

        <div class="flex flex-wrap gap-2">
            <flux:button type="submit">{{ __('Preview') }}</flux:button>
            <flux:button variant="primary" wire:click="create">{{ __('Submit') }}</flux:button>
            <flux:button :href="route('courses.groups', $course)" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
