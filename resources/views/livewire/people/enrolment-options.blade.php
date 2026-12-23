@use('App\People\EnrolmentMethods')

<div class="space-y-4">
    <x-page-header :title="__('Enrolment methods')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Participants'), 'url' => route('courses.participants', $course)], ['label' => __('Enrolment methods'), 'url' => null]]" />

    <x-course-nav :course="$course" />

    <x-table :aria-label="__('Enrolment methods')">
        <x-slot:head>
            <th scope="col">{{ __('Name') }}</th>
            <th scope="col">{{ __('Users') }}</th>
            <th scope="col">{{ __('Up/Down') }}</th>
            <th scope="col">{{ __('Edit') }}</th>
        </x-slot:head>
        @foreach ($methods as $method)
            @php($label = EnrolmentMethods::name($method))
            <tr wire:key="method-{{ $method->id }}" @class(['text-muted' => ! $method->enabled])>
                <th scope="row">
                    {{ $label }}
                    @unless ($method->enabled)
                        <x-badge>{{ __('Off') }}</x-badge>
                    @endunless
                    @if ($method->type === 'guest' && $method->enabled && ! $guestsAllowed)
                        <p class="text-sm font-normal">{{ __('Guest access is switched off for the whole site, so guests cannot get in yet.') }}</p>
                    @endif
                    @if (in_array($method->id, $fixed, true))
                        <p class="text-sm font-normal text-muted">{{ __('Teachers are in this course this way, so only a site manager can switch it on or off.') }}</p>
                    @endif
                </th>
                <td>{{ $method->type === 'guest' ? '-' : $counts->where('method', $method->type)->when($method->type === 'cohort', fn ($rows) => $rows->where('method_id', $method->id))->sum('n') }}</td>
                <td class="whitespace-nowrap">
                    @unless ($loop->first)
                        <flux:button size="sm" variant="ghost" icon="arrow-up" wire:click="move({{ $method->id }}, -1)" :aria-label="__('Move :name up', ['name' => $label])" />
                    @endunless
                    @unless ($loop->last)
                        <flux:button size="sm" variant="ghost" icon="arrow-down" wire:click="move({{ $method->id }}, 1)" :aria-label="__('Move :name down', ['name' => $label])" />
                    @endunless
                </td>
                <td class="whitespace-nowrap">
                    @php($mayChange = ! in_array($method->id, $fixed, true))
                    @if ($mayChange)
                        <flux:button size="sm" variant="ghost" :icon="$method->enabled ? 'eye' : 'eye-slash'" wire:click="flip({{ $method->id }})" :aria-label="$method->enabled ? __('Switch :name off', ['name' => $label]) : __('Switch :name on', ['name' => $label])" />
                    @endif
                    @if ($method->type === 'manual')
                        <flux:button size="sm" variant="ghost" icon="user-plus" :href="route('courses.participants', $course)" wire:navigate :aria-label="__('Enrol users')" />
                    @elseif ($mayChange || $method->type === 'self')
                        <flux:button size="sm" variant="ghost" icon="cog-6-tooth" wire:click="open({{ $method->id }})" :aria-label="__('Settings of :name', ['name' => $label])" />
                    @endif
                    @if ($mayChange && $method->type === 'cohort')
                        <flux:button size="sm" variant="ghost" icon="trash"wire:click="remove({{ $method->id }})" wire:confirm="{{ __('Delete :name? The people it enrolled leave the course. Their work and marks are kept.', ['name' => $label]) }}" :aria-label="__('Delete :name', ['name' => $label])" />
                    @endif
                </td>
            </tr>
        @endforeach
    </x-table>

    @if ($cohorts->isNotEmpty())
        <flux:button wire:click="addCohort">{{ __('Add cohort sync') }}</flux:button>
    @endif

    <flux:modal name="method" class="w-full max-w-2xl">
        <form wire:submit="save" class="space-y-6">
            <flux:heading size="lg">{{ $type === '' ? __('Enrolment methods') : __(EnrolmentMethods::TYPES[$type]) }}</flux:heading>

            <flux:input wire:model="name" :label="__('Custom instance name')" maxlength="150" />

            @if ($type === 'self')
                @unless (in_array($openId, $fixed, true))
                    <x-toggle wire:model="enabled" :label="__('Enable existing enrolments')" :description="__('When off, people who joined themselves cannot open the course.')" />
                @endunless
                <x-toggle wire:model="allowNew" :label="__('Allow new enrolments')" />
                <flux:input type="password" viewable wire:model="key" :label="__('Enrolment key')" :description="__('Capitals and small letters count as the same.')" autocomplete="off" maxlength="100" />
                <x-toggle wire:model="keyless" :label="__('Let people join without a key')" :description="__('Only used when the key is empty. Anyone with an account can then join.')" />
                <x-toggle wire:model="groupKeys" :label="__('Use group enrolment keys')" :description="__('The key of a group lets people in and puts them in that group.')" />
                <flux:input type="number" min="1" max="3650" wire:model="durationDays" :label="__('Enrolment duration in days')" :placeholder="__('Unlimited')" />
                <div class="grid gap-4 sm:grid-cols-2">
                    <flux:select wire:model="notify" :label="__('Notify before enrolment expires')">
                        <option value="no">{{ __('No') }}</option>
                        <option value="teachers">{{ __('Teachers') }}</option>
                        <option value="both">{{ __('Teachers and the enrolled person') }}</option>
                    </flux:select>
                    <flux:input type="number" min="1" max="365" wire:model="notifyDays" :label="__('Days before the end')" />
                </div>
                <x-datetime-input wire:model="opens" :label="__('Enrolment start date')" :description="__('People can join from this moment. Empty means at once.')" />
                <x-datetime-input wire:model="closes" :label="__('Enrolment end date')" :description="__('People can join until this moment. Empty means always.')" />
                <flux:input type="number" min="0" wire:model="maxPeople" :label="__('Max enrolled users')" :description="__('0 means no limit.')" />
                <x-toggle wire:model="welcome" :label="__('Send course welcome message')" :description="__('Goes out when somebody joins.')" />
                <flux:textarea wire:model="welcomeText" rows="4" :label="__('Custom welcome message')" :description="__('Leave this empty for a standard message. Write {name} for the person and {course} for the course.')" maxlength="5000" />
            @elseif ($type === 'guest')
                <x-toggle wire:model="enabled" :label="__('Allow guest access')" :description="__('Guests have an account on this site. They can read the course, but not post, hand in work or take quizzes.')" />
                <flux:input type="password" viewable wire:model="password" :label="__('Password')" :description="__('Empty means no password.')" autocomplete="off" maxlength="100" />
            @elseif ($type === 'cohort')
                @if ($openId)
                    <x-toggle wire:model="enabled" :label="__('Enable existing enrolments')" />
                @endif
                <flux:select wire:model="cohortId" :label="__('Cohort')" required>
                    <option value="">{{ __('Choose...') }}</option>
                    @foreach ($cohorts as $cohort)
                        <option value="{{ $cohort->id }}">{{ $cohort->name }}</option>
                    @endforeach
                </flux:select>
                <flux:select wire:model="role" :label="__('Assign role')" :description="__('A new role counts for people who come in later.')">
                    @foreach ($roles as $option)
                        <option value="{{ $option->value }}">{{ $option->label() }}</option>
                    @endforeach
                </flux:select>
                <flux:select wire:model="groupId" :label="__('Add to group')">
                    <option value="">{{ __('None') }}</option>
                    @foreach ($groups as $group)
                        <option value="{{ $group->id }}">{{ $group->name }}</option>
                    @endforeach
                </flux:select>
            @endif

            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
