@php $groups = App\Groups\Groups::courseChoices(auth()->user(), $course); @endphp

<x-form-section :title="__('Groups to choose from')" open>
    @if ($groups->isEmpty())
        <x-alert tone="warning">
            {{ __('This course has no groups yet. Save this activity, make the groups, and then come back to these settings to offer them.') }}
            <a href="{{ route('courses.groups', $course) }}" target="_blank" rel="noopener" class="font-semibold underline underline-offset-4">{{ __('Groups of this course') }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
        </x-alert>
    @else
        <flux:text>{{ __('Tick each group that students can choose. Leave the places empty when there is no limit. Students who are in a group already take a place too.') }}</flux:text>

        <div class="overflow-hidden rounded-md border border-line bg-surface">
            <div aria-hidden="true" class="flex items-center justify-between gap-3 border-b border-line bg-sunk px-3 py-2 text-sm font-semibold">
                <span>{{ __('Group') }}</span>
                <span class="w-28">{{ __('Places') }}</span>
            </div>
            <ul class="divide-y divide-line">
                @foreach ($groups as $group)
                    <li wire:key="offer-{{ $group->id }}" class="px-3 py-2">
                        <div class="flex items-center justify-between gap-3">
                            <div class="min-w-0 wrap-anywhere">
                                <flux:checkbox wire:model="settings.offered" :value="(string) $group->id" :label="$group->name" />
                            </div>
                            <div class="w-28 shrink-0">
                                <flux:input wire:model="settings.places.{{ $group->id }}" type="number" min="1" max="9999" inputmode="numeric"
                                    :placeholder="__('No limit')" :aria-label="__('Places in :group', ['group' => $group->name])" />
                            </div>
                        </div>
                        @error("settings.places.{$group->id}")
                            <p role="alert" class="mt-1 text-sm text-danger">{{ __('Places must be a whole number from 1 to 9999, or empty.') }}</p>
                        @enderror
                    </li>
                @endforeach
            </ul>
        </div>
    @endif

    @error('settings.offered')
        <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
    @enderror
</x-form-section>

<x-form-section :title="__('What students can do and see')" open>
    <flux:checkbox wire:model="settings.may_change" :label="__('Students can change their group while this activity is open')" />
    <flux:select wire:model="settings.shows" :label="__('Students see')" :description="__('Names stay hidden for a group whose members are not visible to everyone, and with separate groups for all groups but their own.')">
        <flux:select.option value="counts">{{ __('How many places are left') }}</flux:select.option>
        <flux:select.option value="names">{{ __('How many places are left, and who is in each group') }}</flux:select.option>
    </flux:select>
</x-form-section>
