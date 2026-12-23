<div>
    @include('livewire.activities.header', ['heading' => __('Subscribers')])
    <p class="mb-4 text-muted">{{ match ($mode) {
        'forced' => __('Everyone in the course is told about new posts here.'),
        'disabled' => __('Nobody can subscribe to this forum.'),
        default => __('These people are told about new posts here. People can also change it themselves.'),
    } }}</p>

    <div class="mb-4 max-w-xs"><flux:input wire:model.live.debounce.300ms="search" type="search" maxlength="100" :label="__('Search people')" /></div>

    <x-table :aria-label="__('Subscribers')">
        <x-slot:head>
            <th scope="col">{{ __('Name') }}</th>
            <th scope="col">{{ __('Subscribed') }}</th>
        </x-slot:head>
        @forelse ($people as $person)
            <tr wire:key="person-{{ $person->id }}">
                <th scope="row" class="text-start font-normal"><span class="flex items-center gap-3"><x-avatar :user="$person" />{{ $person->name }}</span></th>
                <td>
                    @if ($canChange)
                        <flux:button size="sm" wire:click="choose({{ $person->id }}, {{ $subscribed[$person->id] ? 'false' : 'true' }})" aria-pressed="{{ $subscribed[$person->id] ? 'true' : 'false' }}" :aria-label="__('Subscribe :name', ['name' => $person->name])">{{ $subscribed[$person->id] ? __('Yes') : __('No') }}</flux:button>
                    @else
                        {{ $subscribed[$person->id] ? __('Yes') : __('No') }}
                    @endif
                </td>
            </tr>
        @empty
            <tr><td colspan="2">{{ __('Nobody found') }}</td></tr>
        @endforelse
    </x-table>

    @if ($people->hasPages())
        <flux:pagination :paginator="$people" class="mt-4" />
    @endif
</div>
