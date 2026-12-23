@php
    $actions = ['add' => [__('Add'), 'success'], 'update' => [__('Update'), 'info'], 'skip' => [__('Leave out'), 'neutral'], 'error' => [__('Problem'), 'danger']];
@endphp
<div>
    <x-page-header :title="__('Upload users')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Upload users'), 'url' => null],
    ]">
        {{ __('Add or update many people from a CSV file. New people can get an email with a link to choose their own password.') }}
    </x-page-header>

    @if ($step === 'choose')
        <form wire:submit="preview" class="flex flex-col gap-6">
            <x-card class="flex flex-col gap-6">
                <x-file-input wire:model="file" accept=".csv,.txt" :label="__('CSV file')" />
                <details>
                    <summary class="cursor-pointer text-accent-content">{{ __('What the file must look like') }}</summary>
                    <div class="mt-2 flex flex-col gap-2 text-muted">
                        <p>{{ __('The first row names the columns. Each next row is one person.') }}</p>
                        <p>{{ __('Needed:') }} <code>email</code>, <code>name</code> ({{ __('or') }} <code>firstname</code>, <code>lastname</code>)</p>
                        <p>{{ __('Optional:') }} <code>role</code> (admin, manager, member), <code>timezone</code> (Europe/London), <code>cohort</code> ({{ __('its name or ID') }}), <code>suspended</code> (0, 1)@foreach ($fields as $field), <code>profile_field_{{ $field }}</code>@endforeach</p>
                        <pre class="overflow-x-auto rounded-md bg-sunk p-3 text-sm text-ink">email,name,timezone
ann@example.com,Ann Example,Europe/London
bo@example.com,Bo Example,</pre>
                    </div>
                </details>
                <flux:select wire:model="delimiter" :label="__('Separator between columns')" class="max-w-xs">
                    @foreach (\App\Accounts\PeopleImport::DELIMITERS as $value => $label)
                        <option value="{{ $value }}">{{ __($label) }}</option>
                    @endforeach
                </flux:select>
                <flux:select wire:model="type" :label="__('What to do')" class="max-w-md">
                    @foreach ($types as $value => $label)
                        <option value="{{ $value }}">{{ __($label) }}</option>
                    @endforeach
                </flux:select>
                @if (count($roles) > 1)
                    <flux:select wire:model="role" :label="__('Site role when the file gives none')" class="max-w-xs">
                        @foreach ($roles as $option)
                            <option value="{{ $option->value }}">{{ $option->label() }}</option>
                        @endforeach
                    </flux:select>
                @endif
                @if ($cohorts->isNotEmpty())
                    <flux:select wire:model="cohort" :label="__('Add everyone to a cohort')" class="max-w-xs">
                        <option value="">{{ __('No') }}</option>
                        @foreach ($cohorts as $option)
                            <option value="{{ $option->id }}">{{ $option->name }}</option>
                        @endforeach
                    </flux:select>
                @endif
                <flux:checkbox wire:model="invite" :label="__('Send new people an invitation')" :description="__('Without one they cannot log in yet. You can send it later from the list of users.')" />
            </x-card>
            <div><flux:button type="submit" variant="primary">{{ __('Check the file') }}</flux:button></div>
        </form>
    @else
        <dl class="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="{{ __('Result') }}">
            @foreach ($actions as $action => [$label, $tone])
                <div class="rounded-md border border-line bg-surface p-4">
                    <dt><x-badge :tone="$tone">{{ $label }}</x-badge></dt>
                    <dd class="mt-2 text-2xl font-bold">{{ $counts[$action] }}</dd>
                </div>
            @endforeach
        </dl>

        @if ($step === 'preview')
            <h2 class="mb-3 text-lg font-bold">{{ __('First rows of the file') }}</h2>
            <x-table :aria-label="__('First rows of the file')">
                <x-slot:head>
                    <th scope="col">{{ __('Line') }}</th>
                    <th scope="col">{{ __('Email address') }}</th>
                    <th scope="col">{{ __('Name') }}</th>
                    <th scope="col">{{ __('What happens') }}</th>
                </x-slot:head>
                @foreach ($rows as $row)
                    <tr wire:key="row-{{ $row['line'] }}">
                        <td>{{ $row['line'] }}</td>
                        <td>{{ $row['email'] }}</td>
                        <td>{{ $row['name'] }}</td>
                        <td><x-badge :tone="$actions[$row['action']][1]">{{ $actions[$row['action']][0] }}</x-badge> {{ implode(' ', $row['problems']) }}</td>
                    </tr>
                @endforeach
            </x-table>
            <div class="mt-6 flex flex-wrap gap-2">
                @if ($counts['add'] + $counts['update'] > 0)
                    <flux:button variant="primary" wire:click="start">{{ trans_choice('{1} Upload :count user|[0,*] Upload :count users', $counts['add'] + $counts['update']) }}</flux:button>
                @endif
                <flux:button wire:click="back">{{ __('Back') }}</flux:button>
            </div>
        @elseif ($step === 'running')
            <div wire:poll.keep-alive.500ms="importNext" class="flex flex-col gap-2">
                <x-progress :value="$total ? (int) round(100 * $position / $total) : 0" :label="__(':done of :total rows done', ['done' => $position, 'total' => $total])" />
                <p class="text-muted">{{ __('Keep this page open until it is finished.') }}</p>
            </div>
        @else
            @if ($stopped)
                <x-alert tone="danger" class="mb-6">{{ __('The upload stopped after :done of :total rows because something went wrong. The numbers above are what was done. You can upload the same file again: people who were added are left out.', ['done' => $position, 'total' => $total]) }}</x-alert>
            @else
                <x-alert tone="success" class="mb-6">{{ $choices['invite'] ? __('The file is done. New people have been sent an invitation.') : __('The file is done. No invitations were sent.') }}</x-alert>
            @endif
            <div class="flex flex-wrap gap-2">
                <flux:button variant="primary" :href="route('admin.users.index')" wire:navigate>{{ __('Browse list of users') }}</flux:button>
                <flux:button wire:click="again">{{ __('Upload another file') }}</flux:button>
            </div>
        @endif

        @if ($refused)
            <div class="mt-8 mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-lg font-bold">{{ __('Rows that change nothing') }}</h2>
                <flux:button size="sm" icon="arrow-down-tray" wire:click="downloadProblems">{{ __('Download as CSV') }}</flux:button>
            </div>
            <x-table :aria-label="__('Rows that change nothing')">
                <x-slot:head>
                    <th scope="col">{{ __('Line') }}</th>
                    <th scope="col">{{ __('Email address') }}</th>
                    <th scope="col">{{ __('Reason') }}</th>
                </x-slot:head>
                @foreach ($refused as $row)
                    <tr>
                        <td>{{ $row['line'] }}</td>
                        <td>{{ $row['email'] }}</td>
                        <td>{{ implode(' ', $row['problems']) }}</td>
                    </tr>
                @endforeach
            </x-table>
            @if ($counts['skip'] + $counts['error'] > count($refused))
                <p class="mt-2 text-muted">{{ __('Only the first :count are shown. The download has all of them.', ['count' => count($refused)]) }}</p>
            @endif
        @endif
    @endif
</div>
