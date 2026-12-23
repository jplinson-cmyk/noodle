<div>
    <x-page-header :title="__('Add a new user')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Browse list of users'), 'url' => route('admin.users.index')],
        ['label' => __('Add a new user'), 'url' => null],
    ]">
        {{ $invite
            ? __('They get an email with a link to choose their own password. The link works for :days days.', ['days' => App\People\Accounts::INVITATION_DAYS])
            : __('No email is sent. Give them the password yourself.') }}
    </x-page-header>

    <form wire:submit="save">
        <x-form-section :title="__('General')" open>
            <flux:input wire:model="name" :label="__('Name')" required maxlength="255" autocomplete="off" />
            <flux:input wire:model="email" type="email" :label="__('Email address')" required maxlength="255" autocomplete="off" />
            @if (count($roles) > 1)
                <flux:select wire:model="role" :label="__('Site role')" :description="__('Most people are members. Their role in each course is set in that course.')">
                    @foreach ($roles as $option)
                        <option value="{{ $option->value }}">{{ $option->label() }}</option>
                    @endforeach
                </flux:select>
            @endif
            <flux:select wire:model="timezone" :label="__('Time zone')">
                <option value="">{{ __('Same as the site (:zone)', ['zone' => \App\Settings\Settings::get('timezone')]) }}</option>
                @foreach ($timezones as $zone)
                    <option value="{{ $zone }}">{{ str_replace('_', ' ', $zone) }}</option>
                @endforeach
            </flux:select>
            @if ($cohorts->isNotEmpty())
                <flux:select wire:model="cohort" :label="__('Cohort')">
                    <option value="">{{ __('None') }}</option>
                    @foreach ($cohorts as $option)
                        <option value="{{ $option->id }}">{{ $option->name }}</option>
                    @endforeach
                </flux:select>
            @endif
            @if (auth()->user()->isAdmin())
                <flux:checkbox wire:model.live="invite" :label="__('Send an invitation')" />
                @unless ($invite)
                    <flux:input wire:model="password" type="password" :label="__('Password')" :description="__('The account works at once, so check that the email address is right.')" required autocomplete="new-password" viewable />
                    <flux:checkbox wire:model="mustChange" :label="__('They choose a new password when they first log in')" />
                @endunless
            @endif
        </x-form-section>

        @if ($fields->isNotEmpty())
            <x-form-section :title="__('Other fields')" open>
                @include('livewire.accounts.custom-fields')
            </x-form-section>
        @endif

        <div class="mt-6 flex gap-2">
            <flux:button type="submit" variant="primary">{{ $invite ? __('Send invitation') : __('Add user') }}</flux:button>
            <flux:button :href="route('admin.users.index')" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
