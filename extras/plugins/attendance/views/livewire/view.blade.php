@use('Addons\Attendance\Status')

<section class="space-y-6" aria-label="{{ __('Attendance') }}">
    @if ($asksCode)
        <x-card>
            <form wire:submit="checkIn" class="flex flex-wrap items-end gap-3">
                <flux:input wire:model="code" :label="__('Type the code your teacher shows')" class:input="text-2xl uppercase tracking-widest" field:class="w-full sm:w-72" maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" required />
                <flux:button type="submit" variant="primary" class="max-sm:w-full">{{ __('I am here') }}</flux:button>
            </form>
        </x-card>
    @endif

    @if ($learner)
        <x-card>
            <p class="text-sm text-muted">{{ __('Your attendance') }}</p>
            @if ($counts === [])
                <p class="mt-1">{{ __('You have no marks yet. Your percentage appears here after the first register.') }}</p>
            @else
                <p class="text-[2rem]/[2.375rem] font-bold">{{ $percent === null ? __('No percentage yet') : App\Grades\GradeBook::percent($percent) }}</p>
                <dl class="mt-3 flex flex-wrap gap-x-8 gap-y-2">
                    @foreach (Status::cases() as $status)
                        <div><dt class="text-sm text-muted">{{ $status->label() }}</dt><dd class="text-xl/6 font-bold tabular-nums">{{ $counts[$status->value] ?? 0 }}</dd></div>
                    @endforeach
                </dl>
                @if ($counts[Status::Excused->value] ?? 0)
                    <p class="mt-3 text-sm text-muted">{{ __('Excused does not count in the percentage.') }}</p>
                @endif
            @endif
        </x-card>
    @endif

    @if ($canEdit)
        <flux:button variant="primary" icon="plus" wire:click="edit">{{ __('Add sessions') }}</flux:button>
    @endif

    @if (collect($lists)->every(fn ($sessions) => $sessions->total() === 0))
        <x-empty-state icon="calendar-days" :title="__('No sessions yet')">
            {{ $canEdit ? __('Add the times your class meets. A whole series can be added at once.') : __('The sessions appear here when your teacher has added them.') }}
        </x-empty-state>
    @endif

    @foreach ($lists as $heading => $sessions)
        @continue($sessions->total() === 0)
        <div wire:key="list-{{ $sessions->getPageName() }}">
            <h2 class="mb-3 text-xl/6 font-bold">{{ $heading }}</h2>
            <ul class="space-y-3">
                @foreach ($sessions as $session)
                    @php $mark = $staff ? null : $session->marks->first(); @endphp
                    <li wire:key="session-{{ $session->id }}" class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md border border-line bg-surface p-4">
                        <div class="min-w-0 space-y-1">
                            <p class="font-bold"><x-datetime :value="$session->starts_at" /></p>
                            <p class="text-sm text-muted">
                                {{ trans_choice('{1} :count minute|[2,*] :count minutes', $session->minutes) }}, {{ $session->group->name ?? __('everyone') }}
                            </p>
                            @if ($session->note)
                                <p class="wrap-anywhere">{{ $session->note }}</p>
                            @endif
                            @if ($mark?->note)
                                <p class="text-sm wrap-anywhere"><span class="font-bold">{{ __('Note for you:') }}</span> {{ $mark->note }}</p>
                            @endif
                        </div>

                        @if ($staff)
                            <div class="flex flex-wrap items-center gap-2">
                                @if ($session->takesCode())
                                    <x-badge tone="info"><flux:icon.key variant="micro" aria-hidden="true" />{{ __('Code works now') }}</x-badge>
                                @endif
                                @if ($session->taken_at)
                                    <x-badge tone="success"><flux:icon.check variant="micro" aria-hidden="true" />{{ trans_choice('{0} Nobody marked|{1} :count student marked|[2,*] :count students marked', $session->marks_count) }}</x-badge>
                                @elseif ($session->starts_at->isPast())
                                    <x-badge tone="warning"><flux:icon.exclamation-triangle variant="micro" aria-hidden="true" />{{ __('No register yet') }}</x-badge>
                                @endif
                                <flux:button size="sm" :href="route('attendance.register', $session)" wire:navigate>{{ __('Register') }}<span class="sr-only"> {{ App\Support\LocalTime::display($session->starts_at) }}</span></flux:button>
                                @if ($canEdit)
                                    <flux:button size="sm" variant="ghost" icon="pencil" wire:click="edit({{ $session->id }})" :aria-label="__('Change the session of :date', ['date' => App\Support\LocalTime::display($session->starts_at)])" />
                                    <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $session->id }}, {{ $session->marks_count }})" wire:confirm="{{ trans_choice('{0} Delete this session?|{1} Delete this session and the mark of :count student? This cannot be undone.|[2,*] Delete this session and the marks of :count students? This cannot be undone.', $session->marks_count) }}" :aria-label="__('Delete the session of :date', ['date' => App\Support\LocalTime::display($session->starts_at)])" />
                                @endif
                            </div>
                        @elseif ($mark)
                            @include('attendance::mark', ['status' => $mark->status])
                        @elseif ($learner && $session->starts_at->isPast())
                            <span class="text-sm text-muted">{{ __('No mark yet') }}</span>
                        @endif
                    </li>
                @endforeach
            </ul>
            @if ($sessions->hasPages())
                <flux:pagination :paginator="$sessions" class="mt-4" />
            @endif
        </div>
    @endforeach

    @if ($canEdit)
        <flux:modal name="attendance-session" class="w-full max-w-2xl" :aria-label="$sessionId ? __('Change session') : __('Add sessions')">
            <form wire:submit="save" class="flex flex-col gap-5">
                <h2 class="pe-8 text-xl font-bold">{{ $sessionId ? __('Change session') : __('Add sessions') }}</h2>

                <flux:input type="datetime-local" wire:model="starts_at" :label="$repeats ? __('First day and time') : __('Day and time')" required />
                <flux:input type="number" min="1" max="1440" wire:model="minutes" :label="__('Length in minutes')" class="max-w-40" required />

                @if (count($groups))
                    <flux:select wire:model="group_id" :label="__('For')">
                        <flux:select.option value="">{{ __('Everyone') }}</flux:select.option>
                        @foreach ($groups as $group)
                            <flux:select.option :value="$group->id">{{ $group->name }}</flux:select.option>
                        @endforeach
                    </flux:select>
                @endif

                <flux:input wire:model="note" :label="__('Note (optional)')" :description="__('Such as the room. Students can read it.')" maxlength="500" />

                @unless ($sessionId)
                    <flux:checkbox wire:model.live="repeats" :label="__('Repeat every week')" />
                    @if ($repeats)
                        <flux:checkbox.group wire:model="days" :label="__('On these days')" class="flex flex-wrap gap-x-6 gap-y-3">
                            @foreach ([__('Monday'), __('Tuesday'), __('Wednesday'), __('Thursday'), __('Friday'), __('Saturday'), __('Sunday')] as $day)
                                <flux:checkbox :value="(string) $loop->iteration" :label="$day" />
                            @endforeach
                        </flux:checkbox.group>
                        <flux:input type="date" wire:model="until" :label="__('Last day')" :description="__('At most :count sessions at once.', ['count' => Addons\Attendance\Attendance::MOST])" class="max-w-60" required />
                    @endif
                @endunless

                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
                </div>
            </form>
        </flux:modal>
    @endif
</section>
