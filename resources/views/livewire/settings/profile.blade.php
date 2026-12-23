<div>
    <x-page-header
        :title="__('Edit profile')"
        :breadcrumbs="[['label' => __('Preferences'), 'url' => route('preferences')], ['label' => __('Edit profile'), 'url' => null]]"
    />

    <form wire:submit="updateProfileInformation" class="max-w-4xl">
        <x-form-section :title="__('General')" open>
            <x-form-row :label="__('Full name')" for="name" required>
                <flux:input wire:model="name" id="name" type="text" required autocomplete="name" />
                <flux:error name="name" />
            </x-form-row>
            <x-form-row :label="__('Email address')" for="email" required>
                <flux:input wire:model="email" id="email" type="email" required autocomplete="email" />
                <flux:error name="email" />
                @if ($unverified)
                    <x-alert tone="warning" class="mt-2">
                        {{ __('This address is not confirmed yet.') }}
                        <button type="button" wire:click="resendVerificationNotification" class="cursor-pointer rounded-sm font-medium underline">{{ __('Send the link again') }}</button>
                    </x-alert>
                @endif
            </x-form-row>
            <x-form-row :label="__('Current password')" for="current_password" :help="__('Only needed to change your email address. Your old address gets a message about the change.')">
                <flux:input wire:model="current_password" id="current_password" type="password" autocomplete="current-password" viewable />
                <flux:error name="current_password" />
            </x-form-row>
            <x-form-row :label="__('Email visibility')" for="email_visibility" :help="__('Teachers of your courses and site staff can always see your address.')">
                <flux:select wire:model="email_visibility" id="email_visibility">
                    <option value="hidden">{{ __('Hidden from everyone else') }}</option>
                    <option value="course">{{ __('Visible to people in my courses') }}</option>
                    <option value="everyone">{{ __('Visible to everyone who can open my profile') }}</option>
                </flux:select>
                <flux:error name="email_visibility" />
            </x-form-row>
            <x-form-row :label="__('City or town')" for="city">
                <flux:input wire:model="city" id="city" maxlength="120" />
                <flux:error name="city" />
            </x-form-row>
            <x-form-row :label="__('Country')" for="country">
                <flux:select wire:model="country" id="country" autocomplete="country">
                    <option value="">{{ __('Choose a country') }}</option>
                    @foreach ($countries as $code => $country)
                        <option value="{{ $code }}">{{ $country }}</option>
                    @endforeach
                </flux:select>
                <flux:error name="country" />
            </x-form-row>
            <x-form-row :label="__('Timezone')" for="timezone" :help="__('Dates and times are shown in this timezone.')">
                <flux:select wire:model="timezone" id="timezone" :disabled="(bool) \App\Settings\Settings::get('force_timezone')">
                    <option value="">{{ __('Same as the site (:zone)', ['zone' => \App\Settings\Settings::get('timezone')]) }}</option>
                    @foreach ($timezones as $zone)
                        <option value="{{ $zone }}">{{ str_replace('_', ' ', $zone) }}</option>
                    @endforeach
                </flux:select>
                <flux:error name="timezone" />
            </x-form-row>
            <x-markdown-editor :label="__('Description')" wire:model="description" :description="__('Shown on your profile page.')" rows="5" />
        </x-form-section>

        <x-form-section :title="__('User picture')">
            <x-form-row :label="__('Current picture')">
                <x-avatar :user="$user" size="100" />
                @if ($user->avatar_file_id)
                    <flux:checkbox wire:model="remove_picture" :label="__('Remove this picture')" class="mt-3" />
                @else
                    <p class="mt-1 text-sm text-muted">{{ __('No picture yet, so your initials are shown.') }}</p>
                @endif
            </x-form-row>
            <x-file-input :label="__('New picture')" wire:model="picture" accept="image/jpeg,image/png,image/webp" :description="__('JPG, PNG or WebP. The middle square is used.')" />
            <x-form-row :label="__('Picture description')" for="avatar_description">
                <flux:input wire:model="avatar_description" id="avatar_description" maxlength="200" />
                <flux:error name="avatar_description" />
            </x-form-row>
        </x-form-section>

        <x-form-section :title="__('Interests')">
            <x-form-row :label="__('List of interests')" for="interests" :help="__('Put a comma between them.')">
                <flux:input wire:model="interests" id="interests" maxlength="500" />
                <flux:error name="interests" />
            </x-form-row>
        </x-form-section>

        <x-form-section :title="__('Optional')">
            <x-form-row :label="__('Web page')" for="web_page">
                <flux:input wire:model="web_page" id="web_page" type="url" placeholder="https://" />
                <flux:error name="web_page" />
            </x-form-row>
            <x-form-row :label="__('Phone')" for="phone" :help="__('Only you and site staff see this.')">
                <flux:input wire:model="phone" id="phone" type="tel" autocomplete="tel" />
                <flux:error name="phone" />
            </x-form-row>
            <flux:checkbox
                wire:model="email_notifications"
                :label="__('Email me about course activity')"
                :description="__('Notifications on this site and security emails always arrive.')"
            />
        </x-form-section>

        <div class="mt-6 flex flex-wrap gap-2">
            <flux:button variant="primary" type="submit">{{ __('Update profile') }}</flux:button>
            <flux:button :href="route('user.show')" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
