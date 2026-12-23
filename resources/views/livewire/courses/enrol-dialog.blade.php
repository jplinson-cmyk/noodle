{{-- "Enrol users" on the participants page. --}}
<flux:modal name="enrol" class="w-full max-w-2xl">
    <div class="space-y-6" x-data="{ tab: 'search' }">
        <flux:heading size="lg">{{ __('Enrol users') }}</flux:heading>

        <div class="flex gap-1 border-b border-line pb-2" role="group" aria-label="{{ __('How to choose people') }}">
            <button type="button" class="pill" x-on:click="tab = 'search'" aria-pressed="true" x-bind:aria-pressed="(tab === 'search').toString()" x-bind:class="{ 'is-current': tab === 'search' }">{{ __('Select users') }}</button>
            <button type="button" class="pill" x-on:click="tab = 'email'" aria-pressed="false" x-bind:aria-pressed="(tab === 'email').toString()" x-bind:class="{ 'is-current': tab === 'email' }">{{ __('By email') }}</button>
        </div>

        <div x-show="tab === 'search'" class="space-y-3">
            @if ($pickedPeople->isNotEmpty())
                <ul class="flex flex-wrap gap-2" aria-label="{{ __('Chosen people') }}">
                    @foreach ($pickedPeople as $user)
                        <li wire:key="picked-{{ $user->id }}" class="inline-flex items-center gap-1 rounded-full bg-accent-soft ps-3 text-sm text-accent-content">
                            {{ $user->name }}
                            <button type="button" wire:click="unpick({{ $user->id }})" class="flex size-7 items-center justify-center rounded-full" aria-label="{{ __('Take :name off the list', ['name' => $user->name]) }}">
                                <flux:icon.x-mark variant="micro" aria-hidden="true" />
                            </button>
                        </li>
                    @endforeach
                </ul>
            @endif

            <flux:input wire:model.live.debounce.300ms="person" :label="__('Select users')" :placeholder="__('Name or email')" :description="__('Type at least two letters. People need an account already.')" autocomplete="off" />

            <div role="status">
                @if (Str::length(trim($this->person)) >= 2 && $people->isEmpty())
                    <p class="text-muted">{{ __('No account matches. They may be in this course already, or still have to confirm their email address.') }}</p>
                @endif
            </div>

            @if ($people->isNotEmpty())
                <ul class="max-h-60 divide-y divide-line overflow-y-auto rounded-md border border-line">
                    @foreach ($people as $user)
                        <li wire:key="found-{{ $user->id }}">
                            <button type="button" wire:click="pick({{ $user->id }})" class="flex w-full flex-wrap items-center gap-x-3 px-3 py-2 text-start hover:bg-sunk-strong">
                                <span class="font-medium">{{ $user->name }}</span>
                                <span class="text-sm text-muted">{{ $user->email }}</span>
                            </button>
                        </li>
                    @endforeach
                </ul>
            @endif
        </div>

        <div x-show="tab === 'email'" x-cloak class="space-y-3">
            <flux:textarea wire:model="emails" rows="3" :label="__('Email addresses')" :description="__('One or more, separated by spaces, commas or new lines. Each person needs an account already.')" />

            <div role="status">
                @if ($result)
                    <dl class="space-y-3">
                        @foreach (['added' => __('Added'), 'already' => __('Already in this course'), 'unknown' => __('No active account, or the address is not confirmed yet')] as $outcome => $label)
                            @if ($result[$outcome])
                                <div>
                                    <dt class="font-medium">{{ $label }} ({{ count($result[$outcome]) }})</dt>
                                    <dd class="break-words">{{ implode(', ', $result[$outcome]) }}</dd>
                                </div>
                            @endif
                        @endforeach
                    </dl>
                @endif
            </div>
        </div>

        <flux:select wire:model="role" :label="__('Assign role')">
            @foreach ($addableRoles as $option)
                <option value="{{ $option->value }}">{{ $option->label() }}</option>
            @endforeach
        </flux:select>

        <details wire:ignore.self>
            <summary class="cursor-pointer text-accent-content">{{ __('Show more...') }}</summary>
            <div class="mt-4 grid gap-4 sm:grid-cols-3">
                <flux:select wire:model="startsFrom" :label="__('Starting from')">
                    <option value="now">{{ __('Now') }}</option>
                    <option value="today">{{ __('Today') }}</option>
                    @if ($course->starts_at)
                        <option value="course">{{ __('Course start') }}</option>
                    @endif
                </flux:select>
                <flux:input type="number" min="1" max="3650" wire:model="duration" :label="__('Enrolment duration')" :placeholder="__('Unlimited')" />
                <flux:select wire:model="durationUnit" :label="__('Unit')">
                    <option value="days">{{ __('Days') }}</option>
                    <option value="weeks">{{ __('Weeks') }}</option>
                </flux:select>
            </div>
        </details>

        <div class="flex justify-end gap-2">
            <flux:modal.close>
                <flux:button>{{ __('Cancel') }}</flux:button>
            </flux:modal.close>
            <flux:button variant="primary" x-show="tab === 'search'" wire:click="enrolPicked">{{ __('Enrol users') }}</flux:button>
            <flux:button variant="primary" x-show="tab === 'email'" x-cloak wire:click="add">{{ __('Enrol users') }}</flux:button>
        </div>
    </div>
</flux:modal>
