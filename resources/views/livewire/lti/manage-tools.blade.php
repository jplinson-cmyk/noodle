<div>
    <x-page-header :title="__('External tools')" :breadcrumbs="$course
        ? [['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('External tools'), 'url' => null]]
        : [['label' => __('Site administration'), 'url' => route('admin.index')], ['label' => __('Plugins'), 'url' => route('admin.index', ['tab' => 'plugins'])], ['label' => __('External tools'), 'url' => null]]">
        <x-slot:actions>
            @unless ($editing)
                <flux:button variant="primary" wire:click="add">{{ __('Add tool') }}</flux:button>
            @endunless
        </x-slot:actions>
    </x-page-header>

    <p class="mb-6 text-muted">{{ $course ? __('Tools you add here can only be used in this course.') : __('Tools you add here can be used in every course.') }}</p>

    @if ($editing)
        <x-card class="mb-6" role="region" :aria-label="$toolId ? __('Edit tool') : __('Add tool')">
            <form wire:submit="save" class="space-y-6">
                <h2 class="text-xl/6 font-bold">{{ $toolId ? __('Edit tool') : __('Add tool') }}</h2>
                <flux:input wire:model="name" :label="__('Name')" maxlength="200" required autofocus />
                <flux:textarea wire:model="description" rows="2" :label="__('Description')" />
                <flux:input wire:model="url" type="url" :label="__('Tool address')" placeholder="https://" required />
                <flux:select wire:model.live="version" :label="__('LTI version')" class="max-w-md">
                    <option value="1.3">{{ __('LTI 1.3') }}</option>
                    <option value="1.1">{{ __('LTI 1.0 or 1.1 (key and secret)') }}</option>
                </flux:select>
                {{-- The keys make new fields instead of changing the old ones, which would lose the link to their label. --}}
                @if ($version === '1.1')
                    <div class="space-y-6" wire:key="version-1.1">
                    <flux:input wire:model="consumer_key" :label="__('Key')" autocomplete="off" maxlength="200" />
                    <flux:input wire:model="secret" type="password" :label="__('Secret')" autocomplete="new-password" viewable :description="$hasSecret ? __('A secret is saved. Leave this blank to keep it.') : null" />
                    </div>
                @else
                    <div class="space-y-6" wire:key="version-1.3">
                    <flux:input wire:model="login_url" type="url" :label="__('Login address')" :description="__('Where the tool starts the log in.')" placeholder="https://" />
                    <flux:textarea wire:model="redirects" rows="2" :label="__('Redirect addresses')" :description="__('One on each line, exactly as the tool gives them.')" />
                    </div>
                @endif
                <flux:textarea wire:model="custom_params" rows="2" :label="__('Custom values')" :description="__('One on each line, like chapter=3.')" />
                <flux:select wire:model="container" :label="__('Open the tool')" class="max-w-md">
                    @foreach (App\Lti\LtiType::containers() as $value => $label)
                        <option value="{{ $value }}">{{ $label }}</option>
                    @endforeach
                </flux:select>
                <fieldset class="space-y-3">
                    <legend class="mb-2 text-sm font-medium">{{ __('What the tool receives') }}</legend>
                    @if ($maySharePeople)
                        <flux:checkbox wire:model="shares_name" :label="__('The name of the person')" />
                        <flux:checkbox wire:model="shares_email" :label="__('The e-mail address of the person')" />
                    @elseif ($shares_name || $shares_email)
                        <p class="text-sm text-muted">{{ __('An administrator lets this tool receive names or e-mail addresses. That stops when you change its addresses or key.') }}</p>
                    @else
                        <p class="text-sm text-muted">{{ __('No names or e-mail addresses. Only an administrator can switch that on for a tool.') }}</p>
                    @endif
                    <flux:checkbox wire:model.live="accepts_grades" :label="__('The tool can send grades back')" />
                </fieldset>
                @if ($version === '1.3' && $accepts_grades)
                    <flux:textarea wire:model="public_key" rows="4" :label="__('Public key of the tool')" :description="__('The tool signs its grades, and this key checks them. Paste the whole text, from BEGIN to END.')" placeholder="-----BEGIN PUBLIC KEY-----" />
                @endif
                <flux:checkbox wire:model="is_enabled" :label="__('Can be used')" />
                <div class="flex gap-2">
                    <flux:button type="submit" variant="primary">{{ __('Save tool') }}</flux:button>
                    <flux:button wire:click="close">{{ __('Cancel') }}</flux:button>
                </div>
            </form>
        </x-card>
    @endif

    @if ($tools->isEmpty() && ! $editing)
        <x-empty-state icon="puzzle-piece" :title="__('No tools yet')" />
    @endif

    <ul class="space-y-4">
        @foreach ($tools as $tool)
            <li wire:key="tool-{{ $tool->id }}">
                <x-card class="space-y-4">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                        <div class="min-w-0 flex-1 basis-60">
                            <h2 class="text-xl/6 font-bold wrap-anywhere">{{ $tool->name }}</h2>
                            <p class="mt-1 text-sm text-muted wrap-anywhere">{{ $tool->url }}</p>
                            @if ($tool->description)
                                <p class="mt-2 wrap-anywhere">{{ $tool->description }}</p>
                            @endif
                            <p class="mt-2 flex flex-wrap gap-2">
                                <x-badge>LTI {{ $tool->version }}</x-badge>
                                @unless ($tool->is_enabled)
                                    <x-badge tone="warning">{{ __('Switched off') }}</x-badge>
                                @endunless
                                <span class="text-sm text-muted">{{ trans_choice('Used by :count activity|Used by :count activities', $uses[$tool->id] ?? 0) }}</span>
                            </p>
                        </div>
                        <div class="flex gap-1">
                            <flux:button size="sm" variant="ghost" icon="pencil" wire:click="edit({{ $tool->id }})" :aria-label="__('Edit :name', ['name' => $tool->name])" />
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $tool->id }})" wire:confirm="{{ __('Delete this tool? Activities that use it stop working.') }}" :aria-label="__('Delete :name', ['name' => $tool->name])" />
                        </div>
                    </div>
                    @if ($tool->version === '1.3')
                        <details>
                            <summary class="cursor-pointer text-accent-content">{{ __('Details to give to the tool') }}</summary>
                            <dl class="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
                                @foreach ($platform + [__('Client ID') => $tool->client_id] as $label => $value)
                                    <dt class="text-muted">{{ $label }}</dt>
                                    <dd class="wrap-anywhere select-all">{{ $value }}</dd>
                                @endforeach
                            </dl>
                        </details>
                    @endif
                </x-card>
            </li>
        @endforeach
    </ul>

    @if ($shared->isNotEmpty())
        <h2 class="mt-8 mb-3 text-2xl/7 font-bold">{{ __('Tools for every course') }}</h2>
        <ul class="list-disc space-y-1 ps-5">
            @foreach ($shared as $tool)
                <li wire:key="shared-{{ $tool->id }}">{{ $tool->name }}</li>
            @endforeach
        </ul>
    @endif
</div>
