<div>
    <x-page-header
        :title="__('Browser sessions')"
        :breadcrumbs="[['label' => __('Preferences'), 'url' => route('preferences')], ['label' => __('Browser sessions'), 'url' => null]]"
    >{{ __('Places where you are signed in now. Sign out any you do not know, then change your password.') }}</x-page-header>
    <x-table :aria-label="__('Browser sessions')">
        <x-slot:head>
            <th scope="col">{{ __('Browser') }}</th>
            <th scope="col">{{ __('Address') }}</th>
            <th scope="col">{{ __('Last used') }}</th>
            <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
        </x-slot:head>
        @foreach ($sessions as $session)
            <tr wire:key="{{ $session['key'] }}">
                <th scope="row" class="text-start font-normal">{{ $session['browser'] }}</th>
                <td>{{ $session['ip'] }}</td>
                <td><x-datetime :value="$session['at']" /></td>
                <td>
                    @if ($session['current'])
                        <x-badge tone="success">{{ __('This browser') }}</x-badge>
                    @else
                        <flux:button size="sm" wire:click="signOut('{{ $session['key'] }}')">{{ __('Sign out') }}<span class="sr-only">: {{ $session['browser'] }}</span></flux:button>
                    @endif
                </td>
            </tr>
        @endforeach
    </x-table>
</div>
