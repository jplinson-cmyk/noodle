@php
    $home = $course ? route('badges.course', $course) : route('badges.site');
@endphp
<div>
    <x-page-header
        :title="$badge?->name ?? __('Add a new badge')"
        :breadcrumbs="[...($course
            ? [['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Badges'), 'url' => $home]]
            : [['label' => __('Site administration'), 'url' => route('admin.index')], ['label' => __('General'), 'url' => route('admin.index', ['tab' => 'general'])], ['label' => __('Site badges'), 'url' => $home]]), ['label' => $badge?->name ?? __('Add a new badge'), 'url' => null]]"
    >
        @if ($badge)
            <x-slot:actions>
                @if ($badge->status === 'active')
                    <flux:button wire:click="switchOff">{{ __('Disable access') }}</flux:button>
                @else
                    <flux:button variant="primary" wire:click="switchOn" wire:confirm="{{ __('People can earn this badge from now on, and the ways to earn it cannot be changed while it is available. Continue?') }}">{{ __('Enable access') }}</flux:button>
                @endif
                @if ($awards->total() === 0)
                    <flux:button wire:click="delete" wire:confirm="{{ __('Delete this badge? This cannot be undone.') }}">{{ __('Delete') }}</flux:button>
                @endif
            </x-slot:actions>
        @endif
    </x-page-header>
    @if ($course)<x-course-nav :course="$course" />@endif

    @if ($badge)
        <x-alert :tone="$badge->status === 'active' ? 'success' : 'info'" class="mb-4">
            {{ $badge->status === 'active' ? __('People can earn this badge.') : __('Nobody can earn this badge now. Choose "Enable access" when it is ready.') }}
        </x-alert>
    @endif

    <form wire:submit="save" class="max-w-4xl">
        <x-form-section :title="__('Badge details')" open>
            <x-form-row :label="__('Name')" for="name" required>
                <flux:input wire:model="name" id="name" maxlength="120" required />
                <flux:error name="name" />
            </x-form-row>
            <x-form-row :label="__('Description')" for="description" required>
                <flux:textarea wire:model="description" id="description" rows="3" maxlength="2000" required />
                <flux:error name="description" />
            </x-form-row>
            <x-form-row :label="__('Tags')" for="tags" :help="__('Put a comma between them.')">
                <flux:input wire:model="tags" id="tags" maxlength="500" />
                <flux:error name="tags" />
            </x-form-row>
            @if ($badge?->image)
                <x-form-row :label="__('Current image')">@include('livewire.profile.badge-image', ['badge' => $badge, 'class' => 'size-24'])</x-form-row>
            @endif
            <x-file-input :label="$badge?->image ? __('New image') : __('Image (required)')" wire:model="image" :required="! $badge?->image" accept="image/jpeg,image/png,image/webp" :description="__('A square JPG, PNG or WebP of up to 2 MB.')" />
        </x-form-section>

        <x-form-section :title="__('Ways to earn it')" open>
            @if ($locked)
                <x-alert tone="info">{{ __('These cannot be changed while the badge is available, or once somebody has it.') }}</x-alert>
            @endif
            <fieldset @disabled($locked) class="flex flex-col gap-4">
                <legend class="sr-only">{{ __('Ways to earn it') }}</legend>
                <flux:checkbox wire:model="manual" :disabled="$locked" :label="$course ? __('A teacher gives it by hand') : __('A site manager gives it by hand')" />
                <flux:error name="manual" />
                @if ($course)
                    <flux:checkbox wire:model="finish_course" :disabled="$locked" :label="__('By completing the course')" />
                    @if ($choices->isNotEmpty())
                        <div role="group" aria-labelledby="by-activities" class="flex flex-col gap-3">
                            <p id="by-activities">{{ __('By completing activities') }}</p>
                            @foreach ($choices as $id => $title)
                                <flux:checkbox wire:model="activities" :value="(string) $id" :label="$title" :disabled="$locked" />
                            @endforeach
                            <flux:error name="activities.*" />
                        </div>
                        <flux:select wire:model="needs" :label="__('How many of these activities')" :disabled="$locked" class="max-w-xs">
                            <option value="all">{{ __('All of them') }}</option>
                            <option value="any">{{ __('Any one of them') }}</option>
                        </flux:select>
                    @else
                        <p class="text-sm text-muted">{{ __('No activity in this course records completion yet, so none can be chosen here.') }}</p>
                    @endif
                @endif
            </fieldset>
        </x-form-section>

        <x-form-section :title="__('Message')">
            <x-form-row :label="__('Subject')" for="message_subject">
                <flux:input wire:model="message_subject" id="message_subject" maxlength="200" />
                <flux:error name="message_subject" />
            </x-form-row>
            <x-form-row :label="__('Text')" for="message_body" :help="__('Sent by email with a link to the badge. Without a text, a short standard message is sent.')">
                <flux:textarea wire:model="message_body" id="message_body" rows="4" maxlength="5000" />
                <flux:error name="message_body" />
            </x-form-row>
        </x-form-section>

        <x-sticky-footer>
            <flux:button variant="primary" type="submit">{{ $badge ? __('Save changes') : __('Create badge') }}</flux:button>
            <flux:button :href="$home" wire:navigate>{{ __('Cancel') }}</flux:button>
        </x-sticky-footer>
    </form>

    @if ($badge)
        <section aria-labelledby="recipients" class="mt-10">
            <h2 id="recipients" class="mb-4 text-xl font-bold">{{ __('Recipients (:count)', ['count' => $awards->total()]) }}</h2>
            @if ($canGive)
                <div class="mb-6 max-w-xl">
                    <flux:input wire:model.live.debounce.300ms="search" type="search" icon="magnifying-glass" :label="$course ? __('Give this badge to a student') : __('Give this badge to a person')" :placeholder="__('Type at least two letters of a name')" />
                    @if (mb_strlen(trim($search)) >= 2)
                        <ul class="mt-2 divide-y divide-line rounded-md border border-line bg-surface" aria-live="polite">
                            @forelse ($people as $person)
                                <li wire:key="person-{{ $person->id }}" class="flex items-center justify-between gap-3 px-3 py-2">
                                    <span class="min-w-0 truncate">{{ $person->name }}</span>
                                    <flux:button size="sm" wire:click="give({{ $person->id }})">{{ __('Give badge') }}<span class="sr-only">: {{ $person->name }}</span></flux:button>
                                </li>
                            @empty
                                <li class="px-3 py-2 text-muted">{{ __('Nobody without this badge has this name.') }}</li>
                            @endforelse
                        </ul>
                    @endif
                </div>
            @endif
            @if ($awards->isEmpty())
                <p class="text-muted">{{ __('Nobody has this badge yet.') }}</p>
            @else
                <x-table :aria-label="__('Recipients')">
                    <x-slot:head>
                        <th scope="col">{{ __('Name') }}</th>
                        <th scope="col">{{ __('Date') }}</th>
                        <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
                    </x-slot:head>
                    @foreach ($awards as $award)
                        <tr wire:key="award-{{ $award->id }}">
                            <th scope="row" class="text-start font-normal">{{ $award->user->erased_at ? __('Deleted user') : $award->user->name }}</th>
                            <td><x-datetime :value="$award->awarded_at" /></td>
                            <td>
                                <div class="flex flex-wrap gap-2">
                                    <flux:button size="sm" :href="route('badges.show', $award->hash)" wire:navigate>{{ __('View badge') }}<span class="sr-only">: {{ $award->user->name }}</span></flux:button>
                                    @if ($award->awarded_by !== null)
                                        <flux:button size="sm" wire:click="takeBack({{ $award->id }})" wire:confirm="{{ __('Take this badge back?') }}">{{ __('Take back') }}<span class="sr-only">: {{ $award->user->name }}</span></flux:button>
                                    @endif
                                </div>
                            </td>
                        </tr>
                    @endforeach
                </x-table>
                <div class="mt-4">{{ $awards->links() }}</div>
            @endif
        </section>
    @endif
</div>
