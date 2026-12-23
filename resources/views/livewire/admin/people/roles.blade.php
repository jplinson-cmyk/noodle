{{-- The roles are fixed, so this page explains them. The rules themselves are in app/Policies. --}}
@php
    $roles = [__('Administrator'), __('Manager'), __('Teacher'), __('Assistant'), __('Student')];
    $about = [
        [__('Administrator'), __('Whole site'), __('Controls everything: settings, accounts and all courses.')],
        [__('Manager'), __('Whole site'), __('Creates and runs every course, adds members and manages cohorts and categories.')],
        [__('Teacher'), __('One course'), __('Builds the course, enrols students and gives marks.')],
        [__('Assistant'), __('One course'), __('Marks work and answers questions, but cannot change the course.')],
        [__('Student'), __('One course'), __('Takes part, hands in work and sees their own released marks.')],
        [__('Member'), __('Whole site'), __('Anyone with an account. Gets a role in each course they join.')],
    ];
    $can = [
        [__('Change site settings'), 1, 0, 0, 0, 0],
        [__('Edit, suspend or delete accounts'), 1, 0, 0, 0, 0],
        [__('Add new members'), 1, 1, 0, 0, 0],
        [__('Manage cohorts and categories'), 1, 1, 0, 0, 0],
        [__('Create, delete and restore courses'), 1, 1, 0, 0, 0],
        [__('Enrol teachers'), 1, 1, 0, 0, 0],
        [__('Enrol students and assistants'), 1, 1, 1, 0, 0],
        [__('Change course content and settings'), 1, 1, 1, 0, 0],
        [__('See all work and give marks'), 1, 1, 1, 1, 0],
        [__('Look after forums'), 1, 1, 1, 1, 0],
        [__('Hand in work and take quizzes'), 0, 0, 0, 0, 1],
    ];
@endphp
<x-layouts::app :title="__('Roles and what they can do')">
    <x-page-header :title="__('Roles and what they can do')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Roles and what they can do'), 'url' => null],
    ]" />

    <div class="mb-8">
        <x-table :aria-label="__('Roles')">
            <x-slot:head>
                <th scope="col">{{ __('Role') }}</th>
                <th scope="col">{{ __('Given in') }}</th>
                <th scope="col">{{ __('Description') }}</th>
            </x-slot:head>
            @foreach ($about as [$name, $where, $text])
                <tr><th scope="row">{{ $name }}</th><td>{{ $where }}</td><td>{{ $text }}</td></tr>
            @endforeach
        </x-table>
    </div>

    <h2 class="mb-3 text-lg font-bold">{{ __('What each role can do') }}</h2>
    <x-table :aria-label="__('What each role can do')">
        <x-slot:head>
            <th scope="col">{{ __('Task') }}</th>
            @foreach ($roles as $role)
                <th scope="col">{{ $role }}</th>
            @endforeach
        </x-slot:head>
        @foreach ($can as $row)
            <tr>
                <th scope="row">{{ $row[0] }}</th>
                @foreach (array_slice($row, 1) as $yes)
                    <td>
                        @if ($yes)
                            <flux:icon.check variant="mini" class="text-success" aria-hidden="true" /><span class="sr-only">{{ __('Yes') }}</span>
                        @else
                            <span class="text-muted" aria-hidden="true">–</span><span class="sr-only">{{ __('No') }}</span>
                        @endif
                    </td>
                @endforeach
            </tr>
        @endforeach
    </x-table>
</x-layouts::app>
