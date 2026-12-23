<div wire:poll.15s>
    <x-page-header :title="__('Scheduled tasks')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Server'), 'url' => route('admin.index', ['tab' => 'server'])],
        ['label' => __('Scheduled tasks'), 'url' => null],
    ]">{{ __('The server runs these by itself.') }}</x-page-header>

    @if ($quiet)
        <x-alert tone="warning" class="mb-6">{{ __('No task has run in the last day. The server has to start "php artisan schedule:run" every minute.') }}</x-alert>
    @endif

    <x-table :aria-label="__('Scheduled tasks')">
        <x-slot:head>
            <th scope="col">{{ __('Task') }}</th>
            <th scope="col">{{ __('Schedule') }}</th>
            <th scope="col">{{ __('Last run') }}</th>
            <th scope="col">{{ __('Result') }}</th>
            <th scope="col">{{ __('Next run') }}</th>
            <th scope="col">{{ __('Actions') }}</th>
        </x-slot:head>
        @foreach ($tasks as $task)
            <tr wire:key="task-{{ md5($task['name']) }}">
                <th scope="row" class="min-w-40 font-normal wrap-anywhere">{{ $task['label'] }}</th>
                <td>{{ $task['when'] }}</td>
                <td class="whitespace-nowrap">@if ($task['last'])<x-datetime :value="$task['last']->started_at" />@else{{ __('Never') }}@endif</td>
                <td>
                    @if (! $task['last'])
                        -
                    @elseif ($task['last']->ok === null)
                        <x-badge tone="info">{{ __('Running') }}</x-badge>
                    @elseif ($task['last']->ok)
                        <x-badge tone="success">{{ __('Done') }}</x-badge>
                    @else
                        <x-badge tone="danger">{{ __('Failed') }}</x-badge>
                        <span class="block max-w-md text-sm wrap-anywhere">{{ $task['last']->output }}</span>
                    @endif
                </td>
                <td class="whitespace-nowrap"><x-datetime :value="$task['next']" /></td>
                <td><flux:button size="sm" wire:click="run({{ Js::from($task['name']) }})" :aria-label="__('Run now: :task', ['task' => $task['label']])">{{ __('Run now') }}</flux:button></td>
            </tr>
        @endforeach
    </x-table>
</div>
