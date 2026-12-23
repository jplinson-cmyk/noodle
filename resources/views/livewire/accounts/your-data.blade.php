<div class="max-w-2xl">
    <x-page-header :title="__('Your data')">
        {{ __('Ask for a copy of what this site keeps about you, or ask us to erase your account.') }}
        @if ($contact)
            {{ __('Questions:') }} <a href="mailto:{{ $contact }}" class="text-accent-content hover:underline">{{ $contact }}</a>
        @endif
    </x-page-header>

    <x-card class="mb-6">
        <form wire:submit="send" class="flex flex-col gap-6">
            <flux:radio.group wire:model="type" :label="__('What do you want?')">
                <flux:radio value="export" :label="__('A copy of my data')" :description="__('A ZIP file with your details, work, posts, messages and released marks.')" />
                <flux:radio value="erase" :label="__('Erase my account')" :description="__('Your name and details are removed for good and you can no longer log in. Work, marks and posts stay without your name.')" />
            </flux:radio.group>
            <flux:textarea wire:model="note" :label="__('Message for the administrator')" :description="__('Optional')" rows="3" maxlength="1000" />
            <div><flux:button type="submit" variant="primary">{{ __('Send request') }}</flux:button></div>
        </form>
    </x-card>

    <h2 class="mb-3 text-lg font-bold">{{ __('Your requests') }}</h2>
    @if ($requests->isEmpty())
        <p class="text-muted">{{ __('You have not asked for anything yet.') }}</p>
    @else
        <x-table :aria-label="__('Your requests')">
            <x-slot:head>
                <th scope="col">{{ __('Request') }}</th>
                <th scope="col">{{ __('Date') }}</th>
                <th scope="col">{{ __('Status') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Download') }}</span></th>
            </x-slot:head>
            @foreach ($requests as $request)
                <tr wire:key="request-{{ $request->id }}">
                    <th scope="row">{{ __(\App\Models\DataRequest::TYPES[$request->type]) }}</th>
                    <td><x-datetime :value="$request->created_at" /></td>
                    <td>{{ __(\App\Models\DataRequest::STATUSES[$request->status]) }}</td>
                    <td>
                        @if ($request->canDownload())
                            <flux:button size="sm" icon="arrow-down-tray" :href="route('account.data.download', $request->id)">{{ __('Download') }}</flux:button>
                            <span class="block text-sm text-muted">{{ __('Until') }} <x-datetime :value="$request->completed_at->addDays(\App\Accounts\DataRequests::DAYS)" /></span>
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>
    @endif
</div>
