@use('App\Enums\CourseRole')
@use('App\Livewire\Courses\Participants')
@use('App\People\Download')
@use('App\People\EnrolmentMethods')
@use('App\People\ParticipantQuery')

@php
    $toneOf = ['active' => 'success', 'suspended' => 'warning', 'not_current' => 'neutral'];
    $ariaSort = fn (string $column) => $sort === $column ? ($direction === 'desc' ? 'descending' : 'ascending') : 'none';
    $chips = array_filter([
        'show' => CourseRole::tryFrom($show)?->label(),
        'status' => $staff && $status !== '' ? __(Participants::STATES[$status] ?? '') : null,
        'method' => $staff && $method !== '' ? __(EnrolmentMethods::TYPES[$method] ?? '') : null,
        'group' => $staff ? ($group === 'none' ? __('No group') : $courseGroups->firstWhere('id', (int) $group)?->name) : null,
        'inactive' => $staff && $inactive !== '' ? trans_choice('{1}Inactive for 1 day|[2,*]Inactive for :count days', (int) $inactive) : null,
    ]);
    // On a phone each row is a card, and each cell names itself.
    $cell = 'max-md:flex max-md:items-center max-md:justify-between max-md:gap-4 max-md:before:font-semibold max-md:before:content-[attr(data-label)]';
@endphp

<div class="space-y-4">
    <x-page-header :title="__('Participants')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Participants'), 'url' => null]]">
        @if ($addableRoles)
            <x-slot:actions>
                <flux:modal.trigger name="enrol">
                    <flux:button variant="primary">{{ __('Enrol users') }}</flux:button>
                </flux:modal.trigger>
            </x-slot:actions>
        @endif
    </x-page-header>

    <x-course-nav :course="$course" />

    {{-- Remembered in the browser, so the panel stays as this person left it. --}}
    <x-card class="space-y-4" x-data="{ open: $persist(false).as('participant-filters') }">
        <div role="search" class="flex flex-wrap items-end gap-3">
            <flux:button x-on:click="open = ! open" x-bind:aria-expanded="open.toString()" aria-controls="participant-filters" icon="funnel">
                {{ __('Filters') }}
                @if ($chips)
                    <x-badge tone="info">{{ count($chips) }}</x-badge>
                @endif
            </flux:button>
            <flux:input type="search" wire:model.live.debounce.300ms="search" :label="__('Search')" :placeholder="$staff ? __('Name or email') : __('Name')" icon="magnifying-glass" class="min-w-56 flex-1" />
        </div>

        <div id="participant-filters" x-show="open" x-cloak class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <flux:select wire:model.live="match" :label="__('Match')">
                <option value="all">{{ __('All of the following') }}</option>
                <option value="any">{{ __('Any of the following') }}</option>
            </flux:select>
            @if ($staff)
                <flux:select wire:model.live="status" :label="__('Status')">
                    <option value="">{{ __('Any status') }}</option>
                    @foreach (Participants::STATES as $value => $label)
                        <option value="{{ $value }}">{{ __($label) }}</option>
                    @endforeach
                </flux:select>
                <flux:select wire:model.live="method" :label="__('Enrolment method')">
                    <option value="">{{ __('Any method') }}</option>
                    @foreach (Arr::except(EnrolmentMethods::TYPES, 'guest') as $value => $label)
                        <option value="{{ $value }}">{{ __($label) }}</option>
                    @endforeach
                </flux:select>
                <flux:select wire:model.live="group" :label="__('Group')">
                    <option value="">{{ __('Any group') }}</option>
                    <option value="none">{{ __('No group') }}</option>
                    @foreach ($courseGroups as $option)
                        <option value="{{ $option->id }}">{{ $option->name }}</option>
                    @endforeach
                </flux:select>
            @endif
            <flux:select wire:model.live="show" :label="__('Role')">
                <option value="">{{ __('Any role') }}</option>
                @foreach (CourseRole::cases() as $option)
                    <option value="{{ $option->value }}">{{ $option->label() }}</option>
                @endforeach
            </flux:select>
            @if ($staff)
                <flux:select wire:model.live="inactive" :label="__('Inactive for more than')">
                    <option value="">{{ __('Any time') }}</option>
                    @foreach (ParticipantQuery::PERIODS as $days)
                        <option value="{{ $days }}">{{ trans_choice('{1}1 day|[2,*]:count days', $days) }}</option>
                    @endforeach
                </flux:select>
            @endif
        </div>

        @if ($filtered)
            <div class="flex flex-wrap items-center gap-2">
                @foreach ($chips as $name => $label)
                    <span class="inline-flex items-center gap-1 rounded-full bg-accent-soft ps-3 text-sm text-accent-content" wire:key="chip-{{ $name }}">
                        {{ $label }}
                        <button type="button" wire:click="$set('{{ $name }}', '')" class="flex size-7 items-center justify-center rounded-full" aria-label="{{ __('Remove the filter :name', ['name' => $label]) }}">
                            <flux:icon.x-mark variant="micro" aria-hidden="true" />
                        </button>
                    </span>
                @endforeach
                <flux:button size="sm" variant="ghost" wire:click="clearFilters">{{ __('Clear filters') }}</flux:button>
            </div>
        @endif
    </x-card>

    <x-initials-bar :label="__('First name')" wire:model.live="first" />
    <x-initials-bar :label="__('Last name')" wire:model.live="last" />

    <p role="status" class="font-semibold">{{ trans_choice('{0}No participants found|{1}1 participant found|[2,*]:count participants found', $enrolments->total()) }}</p>

    @if ($enrolments->isEmpty())
        <x-empty-state icon="users" :title="__('Nobody to show')">
            @if ($filtered)
                <x-slot:actions>
                    <flux:button wire:click="clearFilters">{{ __('Clear filters') }}</flux:button>
                </x-slot:actions>
            @endif
        </x-empty-state>
    @else
        <x-table :aria-label="__('Participants')">
            <x-slot:head>
                <tr class="max-md:flex max-md:flex-wrap max-md:items-center">
                @if ($staff)
                    <th scope="col" class="w-10">
                        <input type="checkbox" class="size-4" aria-label="{{ __('Select everyone on this page') }}" @checked(array_diff($enrolments->pluck('id')->all(), $selected) === []) wire:key="page-{{ $enrolments->currentPage() }}-{{ count($selected) }}" x-on:change="$wire.selectPage($event.target.checked)">
                    </th>
                @endif
                @foreach ($staff ? ['name' => __('Name'), 'email' => __('Email address')] : ['name' => __('Name')] as $column => $label)
                    <th scope="col" aria-sort="{{ $ariaSort($column) }}">@include('livewire.reports.sort-button')</th>
                @endforeach
                <th scope="col" class="max-md:hidden">{{ __('Roles') }}</th>
                <th scope="col" class="max-md:hidden">{{ __('Groups') }}</th>
                @if ($staff)
                    <th scope="col" aria-sort="{{ $ariaSort('last_accessed_at') }}">@include('livewire.reports.sort-button', ['column' => 'last_accessed_at', 'label' => __('Last access to course')])</th>
                    <th scope="col" class="max-md:hidden">{{ __('Status') }}</th>
                @endif
                </tr>
            </x-slot:head>

            @foreach ($enrolments as $enrolment)
                @php
                    $person = $enrolment->user;
                    $roles = $canEdit ? array_filter(CourseRole::cases(), fn ($option) => auth()->user()->can('update', [$enrolment, $option])) : [];
                    $state = $enrolment->state();
                    $groups = App\Groups\Groups::shown($person->groups, $person, auth()->user(), $course);
                @endphp

                <tr wire:key="enrolment-{{ $enrolment->id }}" @class(['max-md:relative max-md:block', 'text-muted' => $state !== 'active'])>
                    @if ($staff)
                        <td class="max-md:absolute max-md:end-0 max-md:top-0"><input type="checkbox" class="size-4" wire:model.live="selected" value="{{ $enrolment->id }}" aria-label="{{ __('Select :name', ['name' => $person->name]) }}"></td>
                    @endif
                    <th scope="row" class="max-md:block max-md:pe-10">
                        <span class="flex items-center gap-3">
                            <x-avatar :user="$person" />
                            <span>
                                @if (Route::has('user.show'))
                                    <a href="{{ route('user.show', ['user' => $person, 'course' => $course->id]) }}" wire:navigate class="text-accent-content hover:underline">{{ $person->name }}</a>
                                @else
                                    {{ $person->name }}
                                @endif
                                @if ($staff && $person->suspended_at)
                                    <x-badge tone="warning">{{ __('Account suspended') }}</x-badge>
                                @endif
                            </span>
                        </span>
                    </th>
                    @if ($staff)
                        <td data-label="{{ __('Email address') }}" class="{{ $cell }} max-md:wrap-anywhere">{{ $person->email }}</td>
                    @endif
                    <td data-label="{{ __('Roles') }}" class="{{ $cell }}">
                        @if (count($roles) > 1)
                            <div x-data="{ edit: false }" class="flex items-center gap-1">
                                <x-badge x-show="! edit">{{ $enrolment->role->label() }}</x-badge>
                                <flux:button x-show="! edit" x-on:click="edit = true; $nextTick(() => $refs.role.focus())" size="xs" variant="ghost" icon="pencil" :aria-label="__('Change the role of :name', ['name' => $person->name])" />
                                <div x-show="edit" x-cloak class="min-w-40">
                                    <flux:select size="sm" x-ref="role" x-on:change="$wire.changeRole({{ $enrolment->id }}, $event.target.value); edit = false" x-on:keydown.escape="edit = false" x-on:blur="edit = false" :aria-label="__('Role of :name', ['name' => $person->name])">
                                        @foreach ($roles as $option)
                                            <option value="{{ $option->value }}" @selected($option === $enrolment->role)>{{ $option->label() }}</option>
                                        @endforeach
                                    </flux:select>
                                </div>
                            </div>
                        @else
                            <x-badge>{{ $enrolment->role->label() }}</x-badge>
                        @endif
                    </td>
                    <td data-label="{{ __('Groups') }}" class="{{ $cell }}">
                        <span class="inline-flex items-center gap-1">
                            {{ $groups->isEmpty() ? __('No groups') : $groups->pluck('name')->sort(SORT_NATURAL)->join(', ') }}
                            @if ($canEdit && $courseGroups->isNotEmpty())
                                <flux:button wire:click="openGroups({{ $enrolment->id }})" size="xs" variant="ghost" icon="pencil" :aria-label="__('Change the groups of :name', ['name' => $person->name])" />
                            @endif
                        </span>
                    </td>
                    @if ($staff)
                        <td data-label="{{ __('Last access to course') }}" class="{{ $cell }} whitespace-nowrap">
                            @if ($enrolment->last_accessed_at)
                                <time datetime="{{ $enrolment->last_accessed_at->toIso8601String() }}" title="{{ App\Support\LocalTime::display($enrolment->last_accessed_at) }}">{{ $enrolment->last_accessed_at->diffForHumans(['parts' => 2, 'syntax' => Carbon\CarbonInterface::DIFF_ABSOLUTE]) }}</time>
                            @else
                                {{ __('Never') }}
                            @endif
                        </td>
                        <td data-label="{{ __('Status') }}" class="{{ $cell }} whitespace-nowrap">
                            <span>
                                <x-badge :tone="$toneOf[$state]">{{ __(Participants::STATES[$state]) }}</x-badge>
                                @if ($roles)
                                    <flux:button wire:click="openEnrolment({{ $enrolment->id }})" size="xs" variant="ghost" icon="cog-6-tooth" :aria-label="__('Enrolment details of :name', ['name' => $person->name])" />
                                @endif
                            </span>
                        </td>
                    @endif
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$enrolments" />

        @if ($everyone || $enrolments->hasPages())
            <flux:button size="sm" variant="ghost" wire:click="$toggle('everyone')">{{ match (true) {
                $everyone => __('Show 20 per page'),
                $enrolments->total() > Participants::SHOW_ALL => __('Show :count per page', ['count' => Participants::SHOW_ALL]),
                default => __('Show all :count', ['count' => $enrolments->total()]),
            } }}</flux:button>
        @endif

        <div @class(['flex flex-wrap items-end justify-between gap-4', 'max-md:sticky max-md:bottom-0 max-md:z-10 max-md:border-t max-md:border-line max-md:bg-surface max-md:py-3' => $selected !== []])>
            @if ($staff)
                <div class="space-y-2">
                    @if ($selected)
                        <p role="status" class="text-sm">
                            {{ trans_choice('{1}1 selected|[2,*]:count selected', count($selected)) }}
                            @if (count($selected) < $enrolments->total())
                                <flux:button size="xs" variant="ghost" wire:click="selectEveryone">{{ __('Select all :count participants', ['count' => $enrolments->total()]) }}</flux:button>
                            @endif
                        </p>
                    @endif
                    <flux:select :label="__('With selected users...')" :disabled="$selected === []" x-on:change="$wire.withSelected($event.target.value); $event.target.value = ''" class="max-w-xs">
                        <option value="">{{ __('Choose...') }}</option>
                        <option value="message">{{ __('Send a message') }}</option>
                        <optgroup label="{{ __('Download table data as') }}">
                            @foreach (Download::FORMATS as $value => $label)
                                <option value="{{ $value }}">{{ __($label) }}</option>
                            @endforeach
                        </optgroup>
                        @if ($canEdit)
                            <optgroup label="{{ __('Enrolments') }}">
                                <option value="edit">{{ __('Edit selected enrolments') }}</option>
                                <option value="remove">{{ __('Delete selected enrolments') }}</option>
                            </optgroup>
                        @endif
                    </flux:select>
                </div>
            @endif

            @if ($addableRoles)
                <flux:modal.trigger name="enrol">
                    <flux:button variant="primary">{{ __('Enrol users') }}</flux:button>
                </flux:modal.trigger>
            @endif
        </div>
    @endif

    @if ($addableRoles)
        @include('livewire.courses.enrol-dialog')
    @endif

    @if ($canEdit)
        @include('livewire.courses.enrolment-dialogs')
    @endif

    @if ($staff)
        @include('livewire.reports.message-dialog')
    @endif
</div>
