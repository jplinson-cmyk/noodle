<div>
    @if ($only === [])
        <x-page-header :title="__($about['label'])" :breadcrumbs="[
            ['label' => __('Site administration'), 'url' => route('admin.index')],
            ['label' => __($about['tab']), 'url' => route('admin.index', ['tab' => strtolower($about['tab'])])],
            ['label' => __($about['label']), 'url' => null],
        ]" />
    @endif

    <form wire:submit="save" @if ($only !== []) aria-label="{{ __($about['label']) }}" @endif>
        <x-card class="space-y-6">
            @foreach ($fields as $key => $field)
                @php
                    $id = "setting-{$key}";
                    $label = __($field['label']);
                    $model = "values.{$key}";
                    $native = in_array($field['type'], ['text', 'email', 'number', 'textarea', 'select', 'colour', 'datetime'], true);
                @endphp

                <x-form-row :label="$label" :for="$native ? $id : null" :required="in_array('required', $field['rules'], true)" wire:key="{{ $id }}">
                    @switch ($field['type'])
                        @case ('bool')
                            <flux:checkbox :id="$id" wire:model="{{ $model }}" :aria-label="$label" aria-describedby="{{ $id }}-help" class="my-2" />
                            @break

                        @case ('textarea')
                            <flux:textarea :id="$id" wire:model="{{ $model }}" rows="6" aria-describedby="{{ $id }}-help" />
                            @break

                        @case ('select')
                            <flux:select :id="$id" wire:model="{{ $model }}" aria-describedby="{{ $id }}-help" class="max-w-md">
                                @unless (in_array('required', $field['rules'], true))
                                    <option value="">{{ __('None') }}</option>
                                @endunless
                                @foreach (($field['options'])() as $value => $name)
                                    <option value="{{ $value }}">{{ $name }}</option>
                                @endforeach
                            </flux:select>
                            @break

                        @case ('colour')
                            <div x-data="{ colour: $wire.entangle('{{ $model }}') }" class="flex max-w-xs items-center gap-2">
                                <input type="color" x-bind:value="/^#[0-9a-f]{6}$/i.test(colour) ? colour : '#0f6cbf'" x-on:input="colour = $event.target.value" aria-label="{{ __('Pick a colour') }}" class="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line-strong bg-surface p-1" />
                                <flux:input :id="$id" x-model="colour" :invalid="$errors->has($model)" placeholder="#0f6cbf" maxlength="7" autocomplete="off" aria-describedby="{{ $id }}-help" />
                            </div>
                            @break

                        @case ('image')
                            @if ($current = \App\Settings\SiteImages::url($key))
                                <div class="mb-3 flex flex-wrap items-center gap-4">
                                    <img src="{{ $current }}" alt="{{ __('Current picture') }}" class="max-h-24 max-w-60 rounded-md border border-line bg-white object-contain p-2" />
                                    <flux:button size="sm" wire:click="removeImage('{{ $key }}')" wire:confirm="{{ __('Remove this picture?') }}" :aria-label="__('Remove :picture', ['picture' => $label])">{{ __('Remove') }}</flux:button>
                                </div>
                            @endif
                            <x-file-input :label="$current ? __('Replace it') : __('Choose a picture')" :description="__($field['help'])" :id="$id" wire:model="images.{{ $key }}" accept="{{ $key === 'favicon' ? '.png,.ico' : '.png,.jpg,.jpeg' }}" class="max-w-md" />
                            @break

                        @case ('slots')
                            <div role="group" aria-label="{{ $label }}" aria-describedby="{{ $id }}-help" class="grid max-w-md gap-2">
                                @foreach ([__('First'), __('Second'), __('Third')] as $slot => $place)
                                    <flux:select wire:model="{{ $model }}.{{ $slot }}" :aria-label="$place">
                                        <option value="">{{ __('None') }}</option>
                                        @foreach (($field['options'])() as $value => $name)
                                            <option value="{{ $value }}">{{ $name }}</option>
                                        @endforeach
                                    </flux:select>
                                @endforeach
                            </div>
                            <flux:error name="{{ $model }}.*" />
                            @break

                        @case ('menu')
                            <ul class="grid gap-3" aria-label="{{ $label }}">
                                @foreach ($values[$key] ?? [] as $index => $link)
                                    <li wire:key="link-{{ $index }}" class="grid gap-3 rounded-md border border-line bg-sunk p-3">
                                        <div class="grid gap-3 sm:grid-cols-2">
                                            <flux:input wire:model="{{ $model }}.{{ $index }}.label" :label="__('Text')" maxlength="40" />
                                            <flux:input wire:model="{{ $model }}.{{ $index }}.url" :label="__('Address')" placeholder="https://" maxlength="500" />
                                        </div>
                                        <div class="flex flex-wrap items-center justify-between gap-3">
                                            <flux:checkbox wire:model="{{ $model }}.{{ $index }}.new_tab" :label="__('Open in a new tab')" />
                                            <div class="flex gap-1">
                                                <flux:button size="sm" variant="ghost" icon="arrow-up" wire:click="moveLink({{ $index }}, -1)" :disabled="$loop->first" :aria-label="__('Move link :number up', ['number' => $loop->iteration])" />
                                                <flux:button size="sm" variant="ghost" icon="arrow-down" wire:click="moveLink({{ $index }}, 1)" :disabled="$loop->last" :aria-label="__('Move link :number down', ['number' => $loop->iteration])" />
                                                <flux:button size="sm" variant="ghost" icon="trash" wire:click="removeLink({{ $index }})" :aria-label="__('Remove link :number', ['number' => $loop->iteration])" />
                                            </div>
                                        </div>
                                    </li>
                                @endforeach
                            </ul>
                            @if (count($values[$key] ?? []) < 10)
                                <flux:button size="sm" icon="plus" wire:click="addLink" class="mt-3">{{ __('Add a link') }}</flux:button>
                            @endif
                            @break

                        @default
                            <flux:input
                                :id="$id"
                                wire:model="{{ $model }}"
                                :type="$field['type'] === 'datetime' ? 'datetime-local' : $field['type']"
                                :inputmode="$field['type'] === 'number' ? 'numeric' : null"
                                :class="$field['type'] === 'number' ? 'max-w-32' : 'max-w-md'"
                                aria-describedby="{{ $id }}-help"
                            />
                    @endswitch

                    @unless ($field['type'] === 'image')
                        <flux:error name="{{ $model }}" />
                        <p id="{{ $id }}-help" class="mt-1 text-sm text-muted">
                            {{ __($field['help']) }}
                            <span class="block">{{ __('Default: :value', ['value' => \App\Settings\SettingsRegistry::describe($field, \App\Settings\Settings::DEFAULTS[$key])]) }}</span>
                        </p>
                    @endunless
                </x-form-row>
            @endforeach
        </x-card>

        @if ($only === [])
            <x-sticky-footer>
                <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            </x-sticky-footer>
        @else
            <flux:button type="submit" variant="primary" class="mt-3">{{ __('Save changes') }}</flux:button>
        @endif
    </form>
</div>
