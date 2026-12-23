{{-- One set of restrictions. $path is '' for the main one, or its place inside it, such as conditions.2 --}}
@php
    $model = 'availability'.($path === '' ? '' : '.'.$path);
    $key = str_replace('.', '-', $model);
    $many = count($set['conditions']) > 1;
    $eyes = $depth === 0 && App\Availability\Conditions::eachHasAnEye($set);
    $choices = $this->restrictionChoices;
@endphp

<div class="min-w-0 space-y-3" wire:key="{{ $key }}">
    @if ($set['conditions'] === [])
        <p class="text-muted">{{ $depth === 0 ? __('No restrictions. Everyone in the course can open this.') : __('This set is empty.') }}</p>
    @else
        <div class="flex flex-wrap items-center gap-2" role="group" aria-label="{{ __('How the restrictions count') }}">
            @if ($depth === 0 && ! $eyes)
                @include('livewire.availability.eye', ['model' => $model.'.show'])
            @endif
            <span>{{ __('Student') }}</span>
            <flux:select size="sm" class="w-auto!" wire:model.boolean.live="{{ $model }}.must" :aria-label="__('Must or must not')">
                <option value="true">{{ __('must') }}</option>
                <option value="false">{{ __('must not') }}</option>
            </flux:select>
            <span>{{ __('match') }}</span>
            @if ($many)
                <flux:select size="sm" class="w-auto!" wire:model.live="{{ $model }}.match" :aria-label="__('All or any')">
                    <option value="all">{{ __('all') }}</option>
                    <option value="any">{{ __('any') }}</option>
                </flux:select>
                <span>{{ __('of the following') }}</span>
            @else
                <span>{{ __('the following') }}</span>
            @endif
        </div>

        <ul class="space-y-2">
            @foreach ($set['conditions'] as $index => $condition)
                @php
                    $place = ltrim("$path.conditions.$index", '.');
                    $field = "availability.$place";
                    $id = str_replace('.', '-', $field);
                    $label = collect($choices['types'])->firstWhere('type', $condition['type'])['label'] ?? __('Restriction');
                @endphp
                <li wire:key="{{ $id }}-{{ $condition['type'] }}" class="rounded-md border border-line bg-surface p-3">
                    <div class="flex items-start gap-2">
                        @if ($eyes)
                            @include('livewire.availability.eye', ['model' => $field.'.show'])
                        @endif

                        <fieldset class="min-w-0 flex-1">
                            <legend class="sr-only">{{ $label }}</legend>

                            @if ($condition['type'] === 'set')
                                @include('livewire.availability.set', ['set' => $condition, 'path' => $place, 'depth' => $depth + 1])
                            @else
                                <div class="flex flex-wrap items-center gap-2">
                                    <span class="font-medium" aria-hidden="true">{{ $label }}</span>

                                    @switch($condition['type'])
                                        @case('completion')
                                            <flux:select size="sm" class="w-auto! max-w-full" wire:model="{{ $field }}.activity_id" :aria-label="__('Activity')">
                                                <option value="">{{ __('Choose...') }}</option>
                                                @foreach ($choices['activities'] as $section => $activities)
                                                    <optgroup label="{{ $section }}">
                                                        @foreach ($activities as $value => $title)
                                                            <option value="{{ $value }}">{{ Str::limit($title, 60) }}</option>
                                                        @endforeach
                                                    </optgroup>
                                                @endforeach
                                            </flux:select>
                                            <flux:select size="sm" class="w-auto! max-w-full" wire:model="{{ $field }}.state" :aria-label="__('State')">
                                                <option value="complete">{{ __('must be marked complete') }}</option>
                                                <option value="incomplete">{{ __('must not be marked complete') }}</option>
                                                <option value="passed">{{ __('must be complete with pass grade') }}</option>
                                                <option value="failed">{{ __('must be complete with fail grade') }}</option>
                                            </flux:select>
                                            <x-help :text="__('Pass grade and fail grade only work when that activity has a pass mark in the gradebook. Without one, nobody has passed or failed.')" :label="__('Help with activity completion')" />
                                            @break

                                        @case('date')
                                            <flux:select size="sm" class="w-auto!" wire:model="{{ $field }}.direction" :aria-label="__('From or until')">
                                                <option value="from">{{ __('from') }}</option>
                                                <option value="until">{{ __('until') }}</option>
                                            </flux:select>
                                            <flux:input size="sm" class="w-auto!" type="datetime-local" wire:model="{{ $field }}.at" :aria-label="__('Date and time')" />
                                            @break

                                        @case('grade')
                                            <flux:select size="sm" class="w-auto! max-w-full" wire:model="{{ $field }}.item" :aria-label="__('Grade item')">
                                                <option value="">{{ __('Choose...') }}</option>
                                                <option value="total">{{ __('Course total') }}</option>
                                                @foreach ($choices['items'] as $value => $title)
                                                    <option value="{{ $value }}">{{ Str::limit($title, 60) }}</option>
                                                @endforeach
                                            </flux:select>
                                            <label for="{{ $id }}-min">{{ __('must be at least') }}</label>
                                            <div class="w-24"><flux:input size="sm" type="number" min="0" max="100" step="any" wire:model="{{ $field }}.min" id="{{ $id }}-min" /></div>
                                            <span>%</span>
                                            <label for="{{ $id }}-max">{{ __('and under') }}</label>
                                            <div class="w-24"><flux:input size="sm" type="number" min="0" max="100" step="any" wire:model="{{ $field }}.max" id="{{ $id }}-max" /></div>
                                            <span>%</span>
                                            <x-help :text="__('Leave a box empty for no limit. With both empty, any mark is enough. Only released marks count.')" :label="__('Help with grade limits')" />
                                            @break

                                        @case('group')
                                            <flux:select size="sm" class="w-auto! max-w-full" wire:model="{{ $field }}.group_id" :aria-label="__('Group')">
                                                <option value="">{{ __('(Any group)') }}</option>
                                                @foreach ($choices['groups'] as $value => $name)
                                                    <option value="{{ $value }}">{{ $name }}</option>
                                                @endforeach
                                            </flux:select>
                                            @break

                                        @case('grouping')
                                            <flux:select size="sm" class="w-auto! max-w-full" wire:model="{{ $field }}.grouping_id" :aria-label="__('Grouping')">
                                                <option value="">{{ __('Choose...') }}</option>
                                                @foreach ($choices['groupings'] as $value => $name)
                                                    <option value="{{ $value }}">{{ $name }}</option>
                                                @endforeach
                                            </flux:select>
                                            @break

                                        @case('profile')
                                            <flux:select size="sm" class="w-auto!" wire:model="{{ $field }}.field" :aria-label="__('Profile field')">
                                                @foreach (App\Availability\Conditions::PROFILE_FIELDS as $value)
                                                    <option value="{{ $value }}">{{ Str::ucfirst(App\Availability\Conditions::fieldLabel($value)) }}</option>
                                                @endforeach
                                            </flux:select>
                                            <flux:select size="sm" class="w-auto!" wire:model="{{ $field }}.operator" :aria-label="__('How to compare')">
                                                @foreach (App\Availability\Conditions::OPERATORS as $value)
                                                    <option value="{{ $value }}">{{ App\Availability\Conditions::operatorLabel($value) }}</option>
                                                @endforeach
                                            </flux:select>
                                            <flux:input size="sm" class="w-auto!" wire:model="{{ $field }}.value" maxlength="200" :aria-label="__('Value')" />
                                            @break
                                    @endswitch
                                </div>
                            @endif

                            @if ($condition['type'] !== 'set')
                                @foreach ($errors->get($field.'.*') as $messages)
                                    <p role="alert" class="mt-2 text-sm font-medium text-danger">{{ $messages[0] }}</p>
                                @endforeach
                            @endif
                        </fieldset>

                        <flux:button size="sm" variant="subtle" icon="x-mark" wire:click="removeRestriction('{{ $place }}')" :aria-label="__('Delete restriction :number: :type', ['number' => $loop->iteration, 'type' => $label])" />
                    </div>
                </li>
            @endforeach
        </ul>
    @endif

    <flux:error :name="$model" />

    <flux:modal.trigger :name="'add-'.$key">
        <flux:button size="sm" icon="plus">{{ __('Add restriction...') }}</flux:button>
    </flux:modal.trigger>

    <flux:modal :name="'add-'.$key" class="w-full max-w-xl" :aria-label="__('Add restriction')">
        <div class="space-y-4">
            <flux:heading level="2" size="lg">{{ __('Add restriction...') }}</flux:heading>
            <ul class="space-y-2">
                @foreach ($choices['types'] as $choice)
                    @continue($choice['type'] === 'set' && $depth >= App\Availability\Conditions::MAX_DEPTH)
                    <li class="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[12rem_1fr]">
                        <flux:button wire:click="addRestriction('{{ $choice['type'] }}', '{{ $path }}')" x-on:click="$flux.modal('add-{{ $key }}').close()">{{ $choice['label'] }}</flux:button>
                        <span class="text-sm text-muted">{{ $choice['help'] }}</span>
                    </li>
                @endforeach
            </ul>
            <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
        </div>
    </flux:modal>
</div>
