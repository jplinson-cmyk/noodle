@php($full = $rules->count() >= \Addons\Reminders\Models\Rule::MOST)

<div class="space-y-6">
    <x-page-header :title="__('Reminders')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Reminders'), 'url' => null]]">
        {{ __('Write to students who stay away or have work due, in your own words.') }}
        <x-slot:actions>
            <flux:button variant="primary" wire:click="add" :disabled="$full">{{ __('Add reminder') }}</flux:button>
        </x-slot:actions>
    </x-page-header>

    <x-course-nav :course="$course" />

    @if ($closed)
        <x-alert tone="warning">{{ $closed }}</x-alert>
    @endif
    <div class="space-y-1 text-muted">
        <p>{{ __('Reminders that are on go out once a day.') }} @unless ($closed){{ __('Next time:') }} <x-datetime :value="$next" />@endunless</p>
        <p>{{ __('A student gets at most one a day from this course. Students who finished the course or switched these messages off get none.') }}</p>
        @if ($full)
            <p>{{ __('This course has :count reminders, and that is the most.', ['count' => $rules->count()]) }}</p>
        @endif
    </div>

    @if ($rules->isEmpty())
        <x-empty-state icon="bell" :title="__('No reminders yet')">{{ __('Add one, see who would get it, and then switch it on.') }}</x-empty-state>
    @endif

    <ul class="space-y-4">
        @foreach ($rules as $rule)
            @php($problem = \Addons\Reminders\Due::problem($rule))
            <li wire:key="rule-{{ $rule->id }}">
                <x-card class="space-y-4">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                        <div class="min-w-0 flex-1 basis-60 space-y-2">
                            <h2 class="text-xl/6 font-bold wrap-anywhere">{{ $rule->subject }}</h2>
                            <p class="wrap-anywhere">{{ $rule->when() }}</p>
                            @if ($rule->kind === \Addons\Reminders\Kind::Unfinished && ! $problem)
                                <p class="text-sm text-muted">
                                    @if ($rule->activity->due_at)
                                        {{ __('Due:') }} <x-datetime :value="$rule->activity->due_at" />
                                    @else
                                        {{ __('This activity has no due date. Only students with a due date of their own can get this reminder.') }}
                                    @endif
                                </p>
                            @endif
                            <p class="flex flex-wrap items-center gap-2 text-sm text-muted">
                                <x-badge :tone="$rule->is_on ? 'success' : 'neutral'">{{ $rule->is_on ? __('On') : __('Off') }}</x-badge>
                                <span>{{ trans_choice('At most :count time for each student|At most :count times for each student', $rule->max_times) }}</span>
                                <span>{{ trans_choice('Sent :count time|Sent :count times', $rule->sent_count) }}</span>
                            </p>
                        </div>
                        <div class="flex gap-1">
                            <flux:button size="sm" variant="ghost" icon="pencil" wire:click="edit({{ $rule->id }})" :aria-label="__('Edit :name', ['name' => $rule->subject])" />
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $rule->id }})" wire:confirm="{{ __('Delete this reminder? The list of who got it goes too.') }}" :aria-label="__('Delete :name', ['name' => $rule->subject])" />
                        </div>
                    </div>

                    @if ($problem)
                        <x-alert tone="warning">{{ $problem }}</x-alert>
                    @endif

                    <details>
                        <summary class="cursor-pointer text-accent-content">{{ __('Read the message, with your own name in it') }}</summary>
                        <div class="mt-3 space-y-2 rounded-md border border-line p-4 wrap-anywhere">
                            <p class="font-bold">{{ $rule->write($rule->subject, auth()->user()) }}</p>
                            <p class="whitespace-pre-line">{{ $rule->write($rule->body, auth()->user()) }}</p>
                        </div>
                    </details>

                    <div class="flex flex-wrap gap-2">
                        <flux:button size="sm" wire:click="preview({{ $rule->id }})" aria-expanded="{{ $previewId === $rule->id ? 'true' : 'false' }}">{{ __('Who would get it today') }}</flux:button>
                        <flux:button size="sm" wire:click="turn({{ $rule->id }}, {{ $rule->is_on ? 'false' : 'true' }})" :aria-label="$rule->is_on ? __('Switch off :name', ['name' => $rule->subject]) : __('Switch on :name', ['name' => $rule->subject])">{{ $rule->is_on ? __('Switch off') : __('Switch on') }}</flux:button>
                    </div>

                    @if ($previewId === $rule->id)
                        <div class="space-y-2" role="status" wire:key="preview-{{ $rule->id }}">
                            @if ($students->isEmpty())
                                <p>{{ __('Nobody would get this reminder now.') }}</p>
                            @else
                                <p>{{ trans_choice(':count student would get this reminder now:|:count students would get this reminder now:', $students->count()) }}</p>
                                <ul class="max-h-72 list-disc space-y-1 overflow-y-auto ps-5" tabindex="0" aria-label="{{ __('Who would get it today') }}">
                                    @foreach ($students as $student)
                                        <li wire:key="student-{{ $student->id }}" class="wrap-anywhere">{{ $student->name }}</li>
                                    @endforeach
                                </ul>
                            @endif
                            <p class="text-sm text-muted">{{ __('Students who already got a reminder today, or get another one first, are not in this list.') }}</p>
                        </div>
                    @endif
                </x-card>
            </li>
        @endforeach
    </ul>

    <section aria-labelledby="what-was-sent">
        <h2 id="what-was-sent" class="mb-3 text-2xl/7 font-bold">{{ __('What was sent') }}</h2>
        @if ($sent->isEmpty())
            <p class="text-muted">{{ __('Nothing was sent yet.') }}</p>
        @else
            <x-table :aria-label="__('What was sent')">
                <x-slot:head>
                    <th scope="col">{{ __('Student') }}</th>
                    <th scope="col">{{ __('Reminder') }}</th>
                    <th scope="col">{{ __('Sent') }}</th>
                </x-slot:head>
                @foreach ($sent as $one)
                    <tr wire:key="sent-{{ $one->id }}">
                        <th scope="row">{{ $one->user->name }}</th>
                        <td class="wrap-anywhere">{{ $one->rule->write($one->rule->subject, $one->user) }}</td>
                        <td><x-datetime :value="$one->sent_at" /></td>
                    </tr>
                @endforeach
            </x-table>
            @if ($sent->hasPages())
                <flux:pagination :paginator="$sent" class="mt-4" />
            @endif
        @endif
    </section>

    <flux:modal name="reminder" class="w-full max-w-2xl">
        <form wire:submit="save" class="space-y-5">
            <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ $ruleId ? __('Edit reminder') : __('Add reminder') }}</h2>

            @if ($fixed)
                <p>{{ $rules->find($ruleId)->when() }}</p>
                <p class="text-sm text-muted">{{ __('This reminder was already sent, so what it is about stays. Add another reminder for something else.') }}</p>
            @else
                <flux:select wire:model.live="kind" :label="__('Write to students who')">
                    @foreach (\Addons\Reminders\Kind::cases() as $case)
                        <flux:select.option value="{{ $case->value }}">{{ $case->label() }}</flux:select.option>
                    @endforeach
                </flux:select>
                @if ($kind === 'unfinished')
                    <div wire:key="activity">
                        <flux:select wire:model="activity" :label="__('Activity')" :description="__('Only activities with completion conditions are in this list.')">
                            <flux:select.option value="">{{ __('Choose...') }}</flux:select.option>
                            @foreach ($activities as $one)
                                <flux:select.option value="{{ $one->id }}">{{ $one->title }} ({{ $one->due_at ? __('due :date', ['date' => \App\Support\LocalTime::display($one->due_at)]) : __('no due date') }})</flux:select.option>
                            @endforeach
                        </flux:select>
                    </div>
                @endif
            @endif

            {{-- The key makes a new field for another kind instead of changing the old one, which would lose the link to its label. --}}
            <div class="grid gap-5 sm:grid-cols-2" wire:key="numbers-{{ $kind }}">
                <flux:input type="number" min="1" max="90" required wire:model="days" :label="(\Addons\Reminders\Kind::tryFrom($kind) ?? \Addons\Reminders\Kind::Away)->days()" :description:trailing="$kind === 'unfinished' ? __('The reminder comes once a day from then on.') : __('This is also the time between two reminders.')" />
                <flux:input type="number" min="1" max="5" required wire:model="maxTimes" :label="__('At most this many times for each student')" :description:trailing="$kind === 'away' ? __('Counting starts again when the student has been in the course.') : null" />
            </div>

            <flux:input wire:model="subject" :label="__('Subject')" maxlength="150" required />
            <flux:textarea wire:model="body" rows="7" :label="__('Text')" maxlength="5000" required :description:trailing="__('These words are filled in for each student: {name}, {course} and, in a reminder about an activity, {activity}. A button to the course or the activity comes below the text.')" />

            <div class="flex flex-wrap justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
