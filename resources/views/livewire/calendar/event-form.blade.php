<div>
    <flux:modal name="event-form" class="w-full max-w-2xl" :aria-label="$eventId ? __('Edit event') : __('New event')">
        <form wire:submit="save" x-data="{ more: false }" x-on:modal-show.window="more = $wire.eventId !== null" class="flex flex-col gap-5">
            <h2 class="pe-8 text-xl font-bold">{{ $eventId ? __('Edit event') : __('New event') }}</h2>

            <x-form-row :label="__('Event title')" for="event-title" required>
                <flux:input wire:model="title" id="event-title" maxlength="200" required />
                <flux:error name="title" />
            </x-form-row>

            <x-form-row :label="__('Date and time')" for="event-starts" required>
                <flux:input type="datetime-local" wire:model="starts_at" id="event-starts" required />
                <flux:error name="starts_at" />
            </x-form-row>

            <x-form-row :label="__('Type of event')" for="event-type">
                @if ($eventId)
                    <p id="event-type" class="md:pt-2">{{ ['user' => __('User'), 'group' => __('Group'), 'course' => __('Course'), 'site' => __('Site')][$type] ?? '' }}{{ match ($type) { 'course' => ': '.($courses[(int) $course_id] ?? ''), 'group' => ': '.($groups[(int) $group_id] ?? ''), default => '' } }}</p>
                @else
                    <flux:select wire:model.live="type" id="event-type">
                        @foreach ($types as $value => $label)
                            <option value="{{ $value }}">{{ $label }}</option>
                        @endforeach
                    </flux:select>
                @endif
                <flux:error name="type" />
            </x-form-row>

            @if ($type === 'course' && ! $eventId)
                <x-form-row :label="__('Course')" for="event-course" required>
                    <flux:select wire:model="course_id" id="event-course">
                        <option value="">{{ __('Choose a course') }}</option>
                        @foreach ($courses as $id => $name)
                            <option value="{{ $id }}">{{ $name }}</option>
                        @endforeach
                    </flux:select>
                    <flux:error name="course_id" />
                </x-form-row>
            @elseif ($type === 'group' && ! $eventId)
                <x-form-row :label="__('Group')" for="event-group" required>
                    <flux:select wire:model="group_id" id="event-group">
                        <option value="">{{ __('Choose a group') }}</option>
                        @foreach ($groups as $id => $name)
                            <option value="{{ $id }}">{{ $name }}</option>
                        @endforeach
                    </flux:select>
                    <flux:error name="group_id" />
                </x-form-row>
            @endif

            <div>
                <button type="button" x-on:click="more = ! more" x-bind:aria-expanded="more.toString()" aria-controls="event-more" class="cursor-pointer rounded-sm text-accent-content hover:underline" x-text="more ? @js(__('Show less')) : @js(__('Show more'))">{{ __('Show more') }}</button>
            </div>

            <div id="event-more" x-show="more" x-cloak class="flex flex-col gap-5">
                <x-markdown-editor :label="__('Description')" wire:model="description" id="event-description" rows="4" />

                <x-form-row :label="__('Location')" for="event-location">
                    <flux:input wire:model="location" id="event-location" maxlength="200" />
                    <flux:error name="location" />
                </x-form-row>

                <div class="form-row">
                    <span class="md:pt-2">{{ __('Duration') }}</span>
                    <div class="flex min-w-0 flex-col gap-3">
                        <flux:radio.group wire:model.live="duration" :aria-label="__('Duration')">
                            <flux:radio value="none" :label="__('Without duration')" />
                            <flux:radio value="until" :label="__('Until')" />
                            <flux:radio value="minutes" :label="__('Duration in minutes')" />
                        </flux:radio.group>
                        @if ($duration === 'until')
                            <flux:input type="datetime-local" wire:model="ends_at" :aria-label="__('Until')" />
                            <flux:error name="ends_at" />
                        @elseif ($duration === 'minutes')
                            <flux:input type="number" min="1" max="10080" wire:model="minutes" :aria-label="__('Duration in minutes')" class="max-w-32" />
                            <flux:error name="minutes" />
                        @endif
                    </div>
                </div>

                @if (! $eventId)
                    <div class="flex flex-col gap-3">
                        <flux:checkbox wire:model.live="repeat" :label="__('Repeat this event')" />
                        @if ($repeat)
                            <x-form-row :label="__('Repeat weekly, creating altogether')" for="event-weeks">
                                <flux:input type="number" min="2" max="52" wire:model="weeks" id="event-weeks" class="max-w-32" />
                                <flux:error name="weeks" />
                            </x-form-row>
                        @endif
                    </div>
                @endif
            </div>

            @if ($repeats)
                <flux:checkbox wire:model="whole_series" :label="__('Also change the other events in this series')" />
            @endif

            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </div>
        </form>
    </flux:modal>

    <flux:modal name="event-delete" class="max-w-md" :aria-label="__('Delete event')">
        <div class="flex flex-col gap-5">
            <h2 class="pe-8 text-xl font-bold">{{ __('Delete event') }}</h2>
            <p class="wrap-anywhere">{{ __('Delete ":title"? This cannot be undone.', ['title' => $title]) }}</p>
            @if ($repeats)
                <flux:checkbox wire:model="whole_series" :label="__('Also delete the other events in this series')" />
            @endif
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button variant="danger" wire:click="delete">{{ __('Delete') }}</flux:button>
            </div>
        </div>
    </flux:modal>
</div>
