<div class="space-y-4">
    @include('livewire.groups.header', ['title' => __('Groups')])

    @if ($groups->isEmpty())
        <x-empty-state icon="user-group" :title="__('No groups yet')">
            {{ __('Groups let you split a class for discussions, team work and marking.') }}
            @can('manageGroups', $course)
                <x-slot:actions>
                    <flux:button variant="primary" wire:click="edit">{{ __('Create group') }}</flux:button>
                    <flux:button :href="route('courses.groups.auto', $course)" wire:navigate>{{ __('Auto-create groups') }}</flux:button>
                    <flux:modal.trigger name="group-import"><flux:button>{{ __('Import groups') }}</flux:button></flux:modal.trigger>
                </x-slot:actions>
            @endcan
        </x-empty-state>
    @else
        <div class="grid gap-6 md:grid-cols-2">
            <section aria-labelledby="group-list-heading" class="space-y-4">
                <h2 id="group-list-heading" class="text-xl font-bold">{{ __('Groups') }}</h2>

                <ul class="max-h-96 divide-y divide-line overflow-y-auto rounded-md border border-line bg-surface">
                    @foreach ($groups as $group)
                        <li wire:key="group-{{ $group->id }}">
                            <button type="button" wire:click="$set('chosen', {{ $group->id }})" aria-pressed="{{ $group->is($open) ? 'true' : 'false' }}" class="flex w-full items-center justify-between gap-3 px-4 py-2 text-start hover:bg-sunk-strong aria-pressed:bg-accent-soft aria-pressed:font-semibold aria-pressed:text-accent-content">
                                <span class="min-w-0 wrap-anywhere">{{ $group->name }}</span>
                                <span class="shrink-0 tabular-nums"><span aria-hidden="true">({{ $group->members_count }})</span><span class="sr-only">{{ trans_choice('{1}1 member|[0,*]:count members', $group->members_count) }}</span></span>
                            </button>
                        </li>
                    @endforeach
                </ul>

                @can('manageGroups', $course)
                    <div class="flex flex-wrap gap-2">
                        <flux:button wire:click="edit({{ $open->id }})">{{ __('Edit group settings') }}</flux:button>
                        <flux:button wire:click="remove({{ $open->id }})" wire:confirm="{{ __('Delete the group :name? The people stay in the course.', ['name' => $open->name]) }}">{{ __('Delete selected group') }}</flux:button>
                    </div>
                    <div class="flex flex-wrap gap-2">
                        <flux:button variant="primary" wire:click="edit">{{ __('Create group') }}</flux:button>
                        <flux:button :href="route('courses.groups.auto', $course)" wire:navigate>{{ __('Auto-create groups') }}</flux:button>
                        <flux:modal.trigger name="group-import"><flux:button>{{ __('Import groups') }}</flux:button></flux:modal.trigger>
                    </div>
                @endcan
            </section>

            <section aria-labelledby="group-members-heading" class="space-y-4">
                <h2 id="group-members-heading" class="text-xl font-bold">{{ __('Members of :name', ['name' => $open->name]) }}</h2>

                @if ($open->description)
                    <x-markdown :text="$open->description" />
                @endif

                @if ($members->isEmpty())
                    <p class="text-muted">{{ __('Nobody is in this group yet.') }}</p>
                @else
                    <ul class="max-h-96 divide-y divide-line overflow-y-auto rounded-md border border-line bg-surface">
                        @foreach ($members as $member)
                            <li wire:key="member-{{ $member->id }}" class="flex items-center gap-3 px-4 py-2">
                                <x-avatar :user="$member" size="28" />
                                <span class="min-w-0 wrap-anywhere">{{ $member->name }}</span>
                                <span class="ms-auto text-sm text-muted">{{ $roles->get($member->id)?->label() }}</span>
                            </li>
                        @endforeach
                    </ul>
                @endif

                @can('manageGroups', $course)
                    <flux:button :href="route('courses.groups.members', [$course, $open])" wire:navigate>{{ __('Add/remove users') }}</flux:button>
                @endcan
            </section>
        </div>
    @endif

    @can('manageGroups', $course)
        <flux:modal name="group-form" class="w-full max-w-2xl">
            <form wire:submit="save" class="space-y-6">
                <flux:heading size="lg">{{ $editId ? __('Edit group') : __('Create group') }}</flux:heading>

                <flux:input wire:model="name" :label="__('Group name')" maxlength="150" required />
                <flux:input wire:model="idNumber" :label="__('Group ID number')" maxlength="100" />
                <x-markdown-editor wire:model="description" :label="__('Group description')" rows="4" />
                <x-toggle wire:model="messaging" :label="__('Group messaging')" :description="__('Members get a shared conversation.')" />
                <flux:select wire:model="visibility" :label="__('Group membership visibility')" :description="__('Cannot change once the group has members.')" :disabled="$editId && $groups->firstWhere('id', $editId)?->members_count > 0">
                    @foreach (App\Groups\Groups::VISIBILITIES as $value => $label)
                        <option value="{{ $value }}">{{ __($label) }}</option>
                    @endforeach
                </flux:select>
                <flux:input type="password" viewable wire:model="enrolmentKey" :label="__('Enrolment key')" :description="__('Learners who enrol themselves with this key land in this group. Turn on group keys in the self enrolment settings first.')" autocomplete="off" maxlength="100" />

                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                </div>
            </form>
        </flux:modal>

        <flux:modal name="group-import" class="w-full max-w-lg">
            <form wire:submit="importFile" class="space-y-6">
                <flux:heading size="lg">{{ __('Import groups') }}</flux:heading>
                <p class="text-muted">{{ __('A CSV file with column names in the first row: name (needed), id_number, description, enrolment_key, grouping. Names that exist already are skipped.') }}</p>
                <x-file-input wire:model="file" :label="__('File')" />
                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Import groups') }}</flux:button>
                </div>
            </form>
        </flux:modal>
    @endcan
</div>
