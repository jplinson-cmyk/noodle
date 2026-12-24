{{--
    The items with what is ticked. Needs what ShowsList::listOf() gives, and:
    reader: student for the person of the list, staff for whoever looks at a student, or null for a list of nobody.
    level: of its headings.
--}}
@if ($changes)
    <div wire:offline class="w-full"><x-alert tone="warning">{{ __('You are offline, so what you tick now is not saved.') }}</x-alert></div>
@endif

@foreach ($items->chunkWhile(fn ($item) => $item->kind !== 'heading') as $group)
    <section class="space-y-2" wire:key="group-{{ $group->first()->id }}">
        @if ($group->first()->kind === 'heading')
            <h{{ $level }} class="text-xl/6 font-bold wrap-anywhere">{{ $group->shift()->text }}</h{{ $level }}>
        @endif

        @if ($group->isNotEmpty())
            <ul class="divide-y divide-line rounded-md border border-line bg-surface">
                @foreach ($group as $item)
                    @php
                        $tick = $ticks[$item->id] ?? null;
                        $done = isset($tick->{$list->counts()});
                        $byHand = $changes && ! $item->linkedActivity;
                    @endphp
                    <li wire:key="item-{{ $item->id }}" class="px-4 py-2">
                        @if ($byHand)
                            <label class="flex min-h-11 cursor-pointer items-start gap-3 py-2.5">
                                <input type="checkbox" wire:model.live="ticked.{{ $item->id }}" aria-describedby="about-{{ $item->id }}" class="mt-0.5 size-5 shrink-0 cursor-pointer accent-accent">
                                <span class="min-w-0 wrap-anywhere">{{ $item->text }}</span>
                            </label>
                        @else
                            <div class="flex min-h-11 items-start gap-3 py-2.5">
                                @if ($done)
                                    <flux:icon.check-circle variant="mini" class="mt-0.5 shrink-0 text-success" aria-hidden="true" />
                                @else
                                    <span class="mt-0.5 size-5 shrink-0 rounded-full border border-line-strong" aria-hidden="true"></span>
                                @endif
                                <span class="min-w-0 wrap-anywhere">{{ $item->text }}</span>
                            </div>
                        @endif

                        <div id="about-{{ $item->id }}" class="flex flex-wrap items-center gap-x-3 gap-y-1 ps-8 text-sm text-muted">
                            @if ($item->kind === 'may')
                                <x-badge>{{ __('Optional') }}</x-badge>
                            @endif
                            @if ($reader && ! $done && ! $tick?->by_student && $item->due_at?->isPast())
                                <x-badge tone="danger">{{ __('Past its date') }}</x-badge>
                            @endif
                            @if ($reader && ! $byHand)
                                <span>{{ $done ? __('Done') : __('Not done yet') }}</span>
                            @endif
                            @if ($item->due_at)
                                <span>{{ __('By') }} <x-datetime :value="$item->due_at" /></span>
                            @endif
                            @if ($item->linkedActivity)
                                <span class="wrap-anywhere">
                                    @if ($openable->contains($item->linked_activity_id))
                                        {{ __('Ticks itself when this is finished:') }}
                                        <a href="{{ route('activities.show', $item->linked_activity_id) }}" wire:navigate class="text-accent-content underline-offset-4 hover:underline">{{ $item->linkedActivity->title }}</a>
                                    @else
                                        {{ __('Ticks itself when an activity is finished that you cannot open yet.') }}
                                    @endif
                                </span>
                            @elseif ($reader === 'student' && $list->who_ticks === 'both' && ($done || $tick))
                                <span>{{ $done ? __('Ticked by your teacher') : __('Your teacher has not ticked it yet') }}</span>
                            @elseif ($reader === 'staff')
                                @if ($tick?->by_student)
                                    <span>{{ __('Ticked by the student') }} <x-datetime :value="$tick->by_student" /></span>
                                @elseif ($list->who_ticks === 'both')
                                    <span>{{ __('Not ticked by the student') }}</span>
                                @endif
                                @if ($tick?->by_teacher && $list->who_ticks !== 'student')
                                    <span>{{ $tick->teacher ? __('Ticked by :name', ['name' => $tick->teacher->name]) : __('Ticked by a teacher') }} <x-datetime :value="$tick->by_teacher" /></span>
                                @endif
                            @endif
                        </div>
                    </li>
                @endforeach
            </ul>
        @endif
    </section>
@endforeach
