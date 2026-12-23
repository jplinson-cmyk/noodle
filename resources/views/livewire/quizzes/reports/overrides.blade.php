@use('App\Quizzes\QuizType')
@use('App\Support\LocalTime')
@php
    $here = route('quizzes.overrides', $activity);
    $forUsers = $for === 'user';
    $own = fn ($value) => __('The quiz: :value', ['value' => $value]);
    $date = fn ($value) => $value === null ? __('no date') : LocalTime::display($value);
    $limit = fn (?int $minutes) => $minutes ? trans_choice('{1}1 minute|[2,*]:count minutes', $minutes) : __('No limit');
    $tries = fn (?int $count) => $count ?: __('Unlimited');
@endphp

<div>
    <x-page-header :title="$activity->title" :breadcrumbs="[
        ['label' => $activity->course->code, 'url' => route('courses.show', $activity->course)],
        ['label' => $activity->title, 'url' => route('activities.show', $activity)],
        ['label' => __('Overrides'), 'url' => null],
    ]" />

    <x-tabs :label="__('Quiz')" :items="array_map(fn (array $tab) => [...$tab, 'current' => $tab['url'] === $here], QuizType::tabs($activity))" />

    <div class="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h2 class="text-2xl/7 font-bold">{{ $forUsers ? __('User overrides') : __('Group overrides') }}</h2>
        <div class="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="{{ __('Kind of override') }}" class="flex gap-1">
                <button type="button" wire:click="$set('for', 'user')" aria-pressed="{{ $forUsers ? 'true' : 'false' }}" @class(['pill', 'is-current' => $forUsers])>{{ __('User overrides') }}</button>
                <button type="button" wire:click="$set('for', 'group')" aria-pressed="{{ $forUsers ? 'false' : 'true' }}" @class(['pill', 'is-current' => ! $forUsers])>{{ __('Group overrides') }}</button>
            </div>
            <flux:button variant="primary" wire:click="add" :disabled="$people->isEmpty()">{{ $forUsers ? __('Add user override') : __('Add group override') }}</flux:button>
        </div>
    </div>

    @if ($overrides->isEmpty())
        <x-empty-state icon="adjustments-horizontal" :title="$forUsers ? __('No user overrides yet') : __('No group overrides yet')">
            {{ $forUsers ? __('Give one student other dates, more time, more attempts or their own password.') : ($people->isEmpty() ? __('This course has no groups.') : __('Give a whole group other dates, more time, more attempts or their own password.')) }}
        </x-empty-state>
    @else
        <x-table :aria-label="$forUsers ? __('User overrides') : __('Group overrides')">
            <x-slot:head>
                <th scope="col">{{ $forUsers ? __('User') : __('Group') }}</th>
                <th scope="col">{{ __('Open') }}</th>
                <th scope="col">{{ __('Due') }}</th>
                <th scope="col">{{ __('Close') }}</th>
                <th scope="col">{{ __('Time limit') }}</th>
                <th scope="col">{{ __('Attempts') }}</th>
                <th scope="col">{{ __('Password') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($overrides as $override)
                @php $name = ($override->user ?? $override->group)->name; @endphp
                <tr wire:key="override-{{ $override->id }}">
                    <th scope="row">{{ $name }}</th>
                    @foreach (['opens_at', 'due_at', 'closes_at'] as $column)
                        <td>@if ($override->{$column})<x-datetime :value="$override->{$column}" />@else<span class="text-muted">{{ __('As the quiz') }}</span>@endif</td>
                    @endforeach
                    <td>{{ $override->time_limit_minutes === null ? __('As the quiz') : $limit($override->time_limit_minutes) }}</td>
                    <td>{{ $override->max_attempts === null ? __('As the quiz') : $tries($override->max_attempts) }}</td>
                    <td>{{ $override->password === null ? __('As the quiz') : __('Own password') }}</td>
                    <td class="whitespace-nowrap">
                        <flux:button size="sm" variant="ghost" icon="pencil" wire:click="edit({{ $override->id }})" :aria-label="__('Edit the override for :name', ['name' => $name])" />
                        <flux:button size="sm" variant="ghost" icon="trash" wire:click="askDelete({{ $override->id }})" :aria-label="__('Delete the override for :name', ['name' => $name])" />
                    </td>
                </tr>
            @endforeach
        </x-table>
    @endif

    <flux:modal name="override" class="w-full max-w-2xl">
        <form wire:submit="save" class="space-y-5">
            {{-- Flux puts attributes on the wrapper, so name the dialog itself here. --}}
            <h2 id="override-heading" x-init="$el.closest('dialog').setAttribute('aria-labelledby', 'override-heading')" class="text-xl font-bold">
                {{ match (true) { $current !== null => __('Edit override'), $forUsers => __('Add user override'), default => __('Add group override') } }}
            </h2>
            <p class="text-muted">{{ __('Leave a field empty to keep the setting of the quiz.') }}</p>

            @if ($current)
                <p><strong>{{ $forUsers ? __('User') : __('Group') }}:</strong> {{ ($current->user ?? $current->group)->name }}</p>
                <flux:error name="who" />
            @else
                <flux:select wire:model="who" :label="$forUsers ? __('User') : __('Group')">
                    <option value="">{{ __('Choose...') }}</option>
                    @foreach ($people as $id => $name)
                        <option value="{{ $id }}">{{ $name }}</option>
                    @endforeach
                </flux:select>
            @endif

            <div class="grid gap-5 sm:grid-cols-2">
                <flux:input type="datetime-local" wire:model="opensAt" :label="__('Open the quiz')" :description:trailing="$own($date($activity->opens_at))" />
                <flux:input type="datetime-local" wire:model="dueAt" :label="__('Due date')" :description:trailing="$own($date($activity->due_at))" />
                <flux:input type="datetime-local" wire:model="closesAt" :label="__('Close the quiz')" :description:trailing="$own($date($activity->closes_at))" />
                <flux:input wire:model="minutes" inputmode="numeric" :label="__('Time limit in minutes')" :description:trailing="$own($limit($quiz->time_limit_minutes)).'. '.__('0 means no limit.')" />
                <flux:select wire:model="attempts" :label="__('Attempts allowed')" :description:trailing="$own($tries($quiz->max_attempts))">
                    <option value="">{{ __('As the quiz') }}</option>
                    <option value="0">{{ __('Unlimited') }}</option>
                    @foreach (range(1, 10) as $count)
                        <option value="{{ $count }}">{{ $count }}</option>
                    @endforeach
                    @if ((int) $attempts > 10)
                        <option value="{{ $attempts }}">{{ $attempts }}</option>
                    @endif
                </flux:select>
                <div>
                    <flux:input type="password" viewable wire:model="password" :label="__('Password')" autocomplete="new-password" :description:trailing="$current?->password ? __('One is set. Type a new one to replace it.') : $own($quiz->password ? __('has a password') : __('no password'))" />
                    @if ($current?->password)
                        <label class="mt-2 inline-flex items-center gap-2"><input type="checkbox" class="size-4" wire:model="dropPassword"> {{ __('Remove the password of this override') }}</label>
                    @endif
                </div>
            </div>

            <div class="flex flex-wrap justify-end gap-2">
                <flux:modal.close>
                    <flux:button>{{ __('Cancel') }}</flux:button>
                </flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </div>
        </form>
    </flux:modal>

    <flux:modal name="delete-override" class="max-w-lg">
        <h2 id="delete-override-heading" x-init="$el.closest('dialog').setAttribute('aria-labelledby', 'delete-override-heading')" class="text-xl font-bold">{{ __('Delete this override?') }}</h2>
        <p class="mt-3">{{ __('The settings of the quiz apply again, also to an attempt that is running now.') }}</p>
        <div class="mt-6 flex flex-wrap justify-end gap-2">
            <flux:modal.close>
                <flux:button>{{ __('Cancel') }}</flux:button>
            </flux:modal.close>
            <flux:button variant="danger" wire:click="delete">{{ __('Delete') }}</flux:button>
        </div>
    </flux:modal>
</div>
