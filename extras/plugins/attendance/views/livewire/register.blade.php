@use('Addons\Attendance\Status')

{{-- send() keeps what did not reach the server, so a choice made without a connection is not lost in silence. --}}
<div x-data="{
    lost: {},
    async send(id, call) {
        try { await call(); delete this.lost[id]; } catch { this.lost[id] = call; }
    },
}">
    @include('livewire.activities.header', ['heading' => __('Register: :date', ['date' => App\Support\LocalTime::display($session->starts_at)])])

    <p class="text-muted">{{ trans_choice('{1} :count minute|[2,*] :count minutes', $session->minutes) }}, {{ $session->group->name ?? __('everyone') }}</p>
    @if ($session->note)
        <p class="mt-1 wrap-anywhere">{{ $session->note }}</p>
    @endif

    @if ($session->takesCode())
        <x-card class="my-6 flex flex-wrap items-end justify-between gap-4" wire:poll.10s>
            <div>
                <p>{{ __('Students type this code on the page of this activity. It works until :time.', ['time' => App\Support\LocalTime::display($session->code_until)]) }}</p>
                <p class="mt-2 font-mono text-4xl font-bold tracking-widest sm:text-6xl">{{ $session->code }}</p>
            </div>
            <flux:button wire:click="closeCode">{{ __('Stop the code') }}</flux:button>
        </x-card>
    @elseif (! $closed)
        <x-card class="my-6">
            <p>{{ __('Students can mark themselves as present with a code that you show in class.') }}</p>
            <form wire:submit="openCode" class="mt-3 flex flex-wrap items-end gap-3">
                <flux:input type="number" min="1" max="240" wire:model="minutes" :label="__('Minutes it works')" field:class="w-44" required />
                <flux:button type="submit" icon="key">{{ __('Show a code') }}</flux:button>
            </form>
        </x-card>
    @endif

    @if ($session->group_id === null)
        @include('livewire.groups.picker')
    @endif

    @if ($students->isEmpty())
        <x-empty-state icon="users" :title="__('No students here')" />
    @else
        <dl class="flex flex-wrap gap-x-8 gap-y-2">
            @foreach (Status::cases() as $status)
                <div><dt class="text-sm text-muted">{{ $status->label() }}</dt><dd class="text-xl/6 font-bold tabular-nums">{{ $counts[$status->value] ?? 0 }}</dd></div>
            @endforeach
            <div><dt class="text-sm text-muted">{{ __('No mark yet') }}</dt><dd class="text-xl/6 font-bold tabular-nums">{{ $unmarked }}</dd></div>
        </dl>

        @if ($unmarked)
            <div class="mt-4 flex flex-wrap gap-2">
                @foreach ([Status::Present, Status::Absent] as $status)
                    <flux:button size="sm" :icon="$status->icon()" wire:click="markRest('{{ $status->value }}')" wire:confirm="{{ trans_choice('{1} Mark the :count student without a mark as: :mark?|[2,*] Mark the :count students without a mark as: :mark?', $unmarked, ['mark' => $status->label()]) }}">{{ $status === Status::Present ? __('Mark the rest as present') : __('Mark the rest as absent') }}</flux:button>
                @endforeach
            </div>
        @endif

        <p class="my-4 text-sm text-muted" role="status">
            <span wire:loading.remove.delay>{{ __('Every choice is saved at once. Students can read the notes about themselves.') }}</span>
            <span wire:loading.delay>{{ __('Saving...') }}</span>
        </p>

        <ul class="divide-y divide-line rounded-md border border-line bg-surface">
            @foreach ($students as $student)
                <li wire:key="student-{{ $student->id }}" class="space-y-2 p-3 sm:px-4">
                    <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
                        <div class="flex min-w-0 flex-1 basis-60 items-center gap-3">
                            <x-avatar :user="$student" />
                            <div class="min-w-0">
                                <p class="font-bold wrap-anywhere">{{ $student->name }}</p>
                                @if ($saved->get($student->id)?->by_code)
                                    <p class="text-sm text-muted">{{ __('Marked by the student with the code') }}</p>
                                @endif
                            </div>
                        </div>
                        {{-- A short wait, because the arrow keys pass over the marks in between. --}}
                        <fieldset class="grid w-full grid-cols-4 gap-1 sm:w-96" x-on:change.debounce.250ms="send({{ $student->id }}, () => $wire.mark({{ $student->id }}, $event.target.value))">
                            <legend class="sr-only">{{ $student->name }}</legend>
                            @foreach (Status::cases() as $status)
                                <label @class([
                                    'relative flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-sm border border-line-strong px-1 text-sm hover:bg-sunk-strong sm:flex-row sm:gap-1 has-checked:border-2 has-checked:border-current has-checked:font-bold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
                                    match ($status) {
                                        Status::Present => 'has-checked:bg-success-soft has-checked:text-success',
                                        Status::Late => 'has-checked:bg-warning-soft has-checked:text-warning',
                                        Status::Excused => 'has-checked:bg-info-soft has-checked:text-info',
                                        Status::Absent => 'has-checked:bg-danger-soft has-checked:text-danger',
                                    },
                                ])>
                                    <input type="radio" class="peer sr-only" name="mark-{{ $student->id }}" value="{{ $status->value }}" wire:model="marks.{{ $student->id }}">
                                    <flux:icon :name="$status->icon()" variant="micro" class="hidden peer-checked:block" aria-hidden="true" />
                                    {{ $status->label() }}
                                </label>
                            @endforeach
                        </fieldset>
                    </div>

                    @if ($saved->has($student->id))
                        <div x-data="{ open: @js(filled($notes[$student->id])) }">
                            <button type="button" x-show="! open" x-on:click="open = true; $nextTick(() => $el.nextElementSibling.querySelector('input').focus())" class="rounded-sm text-sm text-accent-content hover:underline">{{ __('Add a note') }}<span class="sr-only"> {{ __('for :name', ['name' => $student->name]) }}</span></button>
                            <div x-show="open" @if (blank($notes[$student->id])) x-cloak @endif>
                                <flux:input size="sm" wire:model="notes.{{ $student->id }}" x-on:change="send({{ $student->id }}, () => $wire.saveNote({{ $student->id }}))" maxlength="300" :aria-label="__('Note for :name', ['name' => $student->name])" :placeholder="__('Note')" />
                                <flux:error name="notes.{{ $student->id }}" />
                            </div>
                        </div>
                    @endif

                    <div role="alert">
                        <p x-show="!! lost[{{ $student->id }}]" x-cloak class="flex flex-wrap items-center gap-2 text-sm text-danger">
                            {{ __('Not saved.') }}
                            <button type="button" x-on:click="send({{ $student->id }}, lost[{{ $student->id }}])" class="rounded-sm font-bold underline">{{ __('Try again') }}<span class="sr-only"> {{ __('for :name', ['name' => $student->name]) }}</span></button>
                        </p>
                    </div>
                </li>
            @endforeach
        </ul>
        @if ($students->hasPages())
            <flux:pagination :paginator="$students" class="mt-4" />
        @endif
    @endif
</div>
