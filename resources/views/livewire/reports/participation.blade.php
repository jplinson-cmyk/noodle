<div class="space-y-4">
    @include('livewire.reports.header')

    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <flux:select wire:model.live="activityId" :label="__('Activity')">
            <option value="">{{ __('Choose...') }}</option>
            @foreach ($activities as $option)
                <option value="{{ $option->id }}">{{ $option->title }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="period" :label="__('Look back')">
            <option value="">{{ __('All days') }}</option>
            @foreach (App\Livewire\Reports\Participation::PERIODS as $days)
                <option value="{{ $days }}">{{ trans_choice('{1}1 day|[2,*]:count days', $days) }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="role" :label="__('Show only')">
            <option value="">{{ __('Any role') }}</option>
            @foreach (App\Enums\CourseRole::cases() as $option)
                <option value="{{ $option->value }}">{{ $option->label() }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="action" :label="__('Show actions')">
            <option value="views">{{ __('View') }}</option>
            <option value="posts">{{ __('Post') }}</option>
        </flux:select>
        @include('livewire.reports.group-menu')
    </div>

    @if (! $activity)
        <x-empty-state icon="chart-bar" :title="__('Choose an activity')">{{ __('You then see how often each person opened it or added work to it.') }}</x-empty-state>
    @elseif ($action === 'posts' && ! $canPost)
        <x-empty-state icon="chart-bar" :title="__('Posts are not counted for this kind of activity')" />
    @elseif ($rows->isEmpty())
        <x-empty-state icon="users" :title="__('No participants found')" />
    @else
        <h2 class="text-xl font-bold">{{ $activity->title }}</h2>
        <p role="status">{{ trans_choice('{1}1 participant|[2,*]:count participants', $rows->total()) }}</p>

        <x-table :aria-label="$activity->title">
            <x-slot:head>
                <th scope="col" class="w-10"><input type="checkbox" class="size-4" aria-label="{{ __('Select everyone on this page') }}" wire:key="page-{{ $rows->currentPage() }}-{{ count($selected) }}" @checked(array_diff($rows->pluck('user_id')->all(), $selected) === []) x-on:change="$wire.selectPage($event.target.checked)"></th>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ $action === 'posts' ? __('Posts') : __('Views') }}</th>
            </x-slot:head>
            @foreach ($rows as $row)
                <tr wire:key="person-{{ $row->user_id }}">
                    <td><input type="checkbox" class="size-4" wire:model.live="selected" value="{{ $row->user_id }}" aria-label="{{ __('Select :name', ['name' => $row->user->name]) }}"></td>
                    <th scope="row">{{ $row->user->name }}</th>
                    <td>{{ $counts->has($row->user_id) ? __('Yes (:count)', ['count' => $counts[$row->user_id]]) : __('No') }}</td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$rows" />

        <div class="flex flex-wrap items-center gap-2">
            <flux:button wire:click="selectIdle">{{ __('Select everyone with No') }}</flux:button>
            <flux:modal.trigger name="selected-message">
                <flux:button variant="primary" :disabled="$selected === []">{{ __('Send a message') }}</flux:button>
            </flux:modal.trigger>
            <span role="status" class="text-sm text-muted">{{ $selected ? trans_choice('{1}1 selected|[2,*]:count selected', count($selected)) : '' }}</span>
        </div>

        @include('livewire.reports.message-dialog')
    @endif

    <p class="text-sm text-muted">{{ __('Views older than about six months are removed.') }}</p>
</div>
