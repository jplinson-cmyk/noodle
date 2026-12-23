<div>
    <x-page-header :title="__('Data requests')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Data requests'), 'url' => null],
    ]">
        {{ __('People who ask for a copy of their data, or to have it erased.') }}
        <x-slot:actions>
            <flux:modal.trigger name="new-request"><flux:button variant="primary" icon="plus">{{ __('New request') }}</flux:button></flux:modal.trigger>
        </x-slot:actions>
    </x-page-header>

    <flux:error name="account" class="mb-4" />
    @if ($requests->contains('type', 'erase'))
        <div class="mb-4">@include('livewire.admin.kept-in-backups')</div>
    @endif
    <flux:select class="mb-4 max-w-xs" wire:model.live="status" :label="__('Status')">
        <option value="">{{ __('All') }}</option>
        @foreach (\App\Models\DataRequest::STATUSES as $value => $label)
            <option value="{{ $value }}">{{ __($label) }}</option>
        @endforeach
    </flux:select>

    @if ($requests->isEmpty())
        <x-empty-state icon="shield-check" :title="__('No requests')" />
    @else
        <x-table :aria-label="__('Data requests')">
            <x-slot:head>
                <th scope="col">{{ __('User') }}</th>
                <th scope="col">{{ __('Type') }}</th>
                <th scope="col">{{ __('Requested by') }}</th>
                <th scope="col">{{ __('Date') }}</th>
                <th scope="col">{{ __('Status') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($requests as $request)
                <tr wire:key="request-{{ $request->id }}">
                    <th scope="row">
                        <flux:link :href="route('admin.users.edit', $request->user)" wire:navigate>{{ $request->user->name }}</flux:link>
                        @if ($request->note)<span class="block text-sm font-normal wrap-anywhere text-muted">{{ $request->note }}</span>@endif
                    </th>
                    <td>{{ __(\App\Models\DataRequest::TYPES[$request->type]) }}</td>
                    <td>{{ $request->requester->name }}</td>
                    <td><x-datetime :value="$request->created_at" /></td>
                    <td>
                        <x-badge :tone="['pending' => 'warning', 'complete' => 'success', 'failed' => 'danger'][$request->status] ?? 'neutral'">{{ __(\App\Models\DataRequest::STATUSES[$request->status]) }}</x-badge>
                        @if ($request->handler)<span class="block text-sm text-muted">{{ $request->handler->name }}</span>@endif
                        @if ($request->isStalled())<span class="block text-sm text-muted">{{ __('Taking too long. Is the queue worker running?') }}</span>@endif
                    </td>
                    <td class="whitespace-nowrap">
                        @if ($request->status === 'pending')
                            <flux:button size="sm" variant="primary" wire:click="approve({{ $request->id }})" wire:confirm="{{ $request->type === 'erase' ? __('Erase :name for good? This cannot be undone.', ['name' => $request->user->name]) : __('Make a copy of the data of :name?', ['name' => $request->user->name]) }}" :aria-label="__('Approve').': '.__(\App\Models\DataRequest::TYPES[$request->type]).', '.$request->user->name">{{ __('Approve') }}</flux:button>
                            <flux:button size="sm" wire:click="reject({{ $request->id }})" wire:confirm="{{ __('Reject this request?') }}" :aria-label="__('Reject').': '.__(\App\Models\DataRequest::TYPES[$request->type]).', '.$request->user->name">{{ __('Reject') }}</flux:button>
                        @elseif ($request->status === 'failed' || $request->isStalled())
                            <flux:button size="sm" variant="primary" wire:click="approve({{ $request->id }})">{{ __('Try again') }}</flux:button>
                            <flux:button size="sm" wire:click="reject({{ $request->id }})" wire:confirm="{{ __('Reject this request?') }}" :aria-label="__('Reject').': '.__(\App\Models\DataRequest::TYPES[$request->type]).', '.$request->user->name">{{ __('Reject') }}</flux:button>
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>
        <flux:pagination :paginator="$requests" class="mt-4" />
    @endif

    <flux:modal name="new-request" class="w-full max-w-lg" :aria-label="__('New request')">
        <form wire:submit="add" class="flex flex-col gap-4">
            <h2 class="text-lg font-bold">{{ __('New request') }}</h2>
            <flux:input wire:model="email" type="email" :label="__('Email address of the person')" required autocomplete="off" />
            <flux:select wire:model="type" :label="__('Type')">
                @foreach (\App\Models\DataRequest::TYPES as $value => $label)
                    <option value="{{ $value }}">{{ __($label) }}</option>
                @endforeach
            </flux:select>
            <flux:textarea wire:model="note" :label="__('Note')" rows="3" maxlength="1000" />
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Add') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
