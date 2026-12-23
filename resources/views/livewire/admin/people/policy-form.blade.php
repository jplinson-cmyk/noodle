<div>
    <x-page-header :title="$heading" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Policies'), 'url' => route('admin.policies')],
        ['label' => $heading, 'url' => null],
    ]" />

    <x-card>
        <form wire:submit="save" class="flex flex-col gap-6">
            <flux:input wire:model="title" :label="__('Name')" required maxlength="150" />
            <flux:select wire:model="type" :label="__('Type')">
                @foreach (\App\Models\SitePolicy::TYPES as $value => $label)
                    <option value="{{ $value }}">{{ __($label) }}</option>
                @endforeach
            </flux:select>
            <flux:select wire:model="audience" :label="__('Who can read it')" :description="__('Choose everyone to show it on the registration page. People agree to it once they are signed in.')">
                @foreach (\App\Models\SitePolicy::AUDIENCES as $value => $label)
                    <option value="{{ $value }}">{{ __($label) }}</option>
                @endforeach
            </flux:select>
            <x-markdown-editor wire:model="summary" :label="__('Summary')" :description="__('Optional. A few plain lines people see first.')" rows="4" />
            <x-markdown-editor wire:model="body" :label="__('Full text')" rows="16" />
            <flux:select wire:model="status" :label="__('Status')" :description="__('Only an active policy is shown. A policy that is not optional stops people, you too, until they agree.')">
                @foreach (\App\Models\SitePolicy::STATUSES as $value => $label)
                    <option value="{{ $value }}">{{ __($label) }}</option>
                @endforeach
            </flux:select>
            <flux:checkbox wire:model="optional" :label="__('Agreeing is optional')" />
            @if ($agreed > 0)
                <flux:checkbox wire:model="minor" :label="__('This is a small change')" :description="trans_choice('{1} :count person agreed to this version. Tick this for a spelling fix, or they are asked again.|[2,*] :count people agreed to this version. Tick this for a spelling fix, or they are asked again.', $agreed)" />
            @endif
            <div class="flex gap-2">
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
                <flux:button :href="route('admin.policies')" wire:navigate>{{ __('Cancel') }}</flux:button>
            </div>
        </form>
    </x-card>
</div>
