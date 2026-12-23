<div>
    <x-page-header :title="__('Copy course')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Copy course'), 'url' => null]]">
        {{ __('Makes a new course with the same sections, activities, files, groups and settings.') }}
    </x-page-header>

    <x-course-nav :course="$course" />

    <form wire:submit="copy">
        <x-form-section :title="__('General')" open>
            <flux:input wire:model="title" :label="__('Course full name')" required maxlength="200" />
            <flux:input wire:model="code" :label="__('Course short name')" :description="__('Every course needs its own.')" required maxlength="50" />
            <flux:select wire:model="category_id" :label="__('Course category')" required>
                @foreach ($categories as $id => $name)
                    <option value="{{ $id }}">{{ $name }}</option>
                @endforeach
            </flux:select>
            <flux:select wire:model.boolean="is_published" :label="__('Course visibility')">
                <option value="false">{{ __('Hide') }}</option>
                <option value="true">{{ __('Show') }}</option>
            </flux:select>
            <x-datetime-input wire:model="starts_at" :label="__('Course start date')" />
            <x-datetime-input wire:model="ends_at" :label="__('Course end date')" />
            <flux:checkbox disabled :label="__('Keep user data')" :description="__('Student work is never copied.')" />
        </x-form-section>

        <x-alert class="my-4">
            {{ __('Student work, marks, posts and enrolments are never copied. You become a teacher of the new course. The dates of its activities stay as they are here, so check them.') }}
        </x-alert>

        <x-sticky-footer>
            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary">{{ __('Copy and return') }}</flux:button>
                <flux:button wire:click="copy(true)">{{ __('Copy and view') }}</flux:button>
                <flux:button :href="route('courses.show', $course)" wire:navigate>{{ __('Cancel') }}</flux:button>
            </div>
        </x-sticky-footer>
    </form>

    @if ($copies->isNotEmpty())
        <section class="mt-8" aria-labelledby="copy-progress" @if ($copies->whereIn('status', ['queued', 'running'])->isNotEmpty() || $viewing) wire:poll.5s="arrive" @endif>
            <flux:heading level="2" id="copy-progress" class="mb-3">{{ __('Copy progress') }}</flux:heading>
            @if ($viewing)
                <p class="mb-3" role="status">{{ __('The new course opens here as soon as it is ready. You can also leave this page.') }}</p>
            @endif
            <x-table :aria-label="__('Copies of this course')">
                <x-slot:head>
                    <th scope="col">{{ __('Copy') }}</th>
                    <th scope="col">{{ __('Asked by') }}</th>
                    <th scope="col">{{ __('Asked on') }}</th>
                    <th scope="col">{{ __('Status') }}</th>
                </x-slot:head>
                @foreach ($copies as $copy)
                    <tr wire:key="copy-{{ $copy->id }}">
                        <th scope="row">
                            @if ($copy->target)
                                <a href="{{ route('courses.show', $copy->target) }}" wire:navigate class="underline">{{ $copy->target->title }}</a>
                            @else
                                {{ $copy->settings['title'] }}
                            @endif
                        </th>
                        <td>{{ $copy->user->name }}</td>
                        <td><x-datetime :value="$copy->created_at" /></td>
                        <td>
                            @switch($copy->status)
                                @case('queued') <x-badge>{{ __('Queued') }}</x-badge> @break
                                @case('running') <x-badge>{{ __('In progress') }}</x-badge> @break
                                @case('complete') <x-badge tone="success">{{ __('Complete') }}</x-badge> @break
                                @default <x-badge tone="danger">{{ __('Failed') }}</x-badge>
                                    <p class="mt-1 text-sm">{{ __('Nothing was copied. Is the short name still free? Then try again.') }}</p>
                            @endswitch
                            @if ($copy->settings['check'] ?? [])
                                <p class="mt-1 text-sm">{{ __('Hidden until you check them: :titles', ['titles' => implode(', ', $copy->settings['check'])]) }}</p>
                            @endif
                        </td>
                    </tr>
                @endforeach
            </x-table>
        </section>
    @endif
</div>
