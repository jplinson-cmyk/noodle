@use('App\Enums\SubmissionStatus')
@use('App\Grades\Scales')
@use('App\Livewire\Assignments\SubmissionList')

@php
    $remaining = $row->dates->remaining($row->sent);
    $isValue = $this->item->type === 'value';
@endphp

<div
    class="flex min-h-screen flex-col lg:h-screen"
    x-data="{ dirty: false }"
    x-on:beforeunload.window="dirty && $event.preventDefault()"
    x-on:marks-saved.window="dirty = false"
>
    <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2">
        <flux:button variant="ghost" icon="x-mark" :href="route('assignments.submissions', $activity)" :aria-label="__('Close the grader')" />
        <div class="min-w-0 flex-1">
            <a href="{{ route('activities.show', $activity) }}" class="block truncate font-bold text-accent-content hover:underline">{{ $activity->title }}</a>
            <a href="{{ route('courses.show', $activity->course) }}" class="block truncate text-sm text-muted hover:underline">{{ $activity->course->title }}</a>
        </div>

        <nav aria-label="{{ __('Students') }}" class="flex w-full flex-wrap items-center gap-2 lg:w-auto">
            <flux:button icon="chevron-left" :disabled="$before === null" :href="$before === null ? null : route('assignments.grader', [$activity, $before, 'show' => $show])" :aria-label="__('Previous student')" />
            <flux:dropdown>
                <flux:button icon:trailing="chevron-down">{{ __(':place of :count', ['place' => $place, 'count' => $others->count()]) }}</flux:button>
                <flux:menu class="max-h-96 overflow-y-auto">
                    @foreach ($others as $other)
                        <flux:menu.item wire:key="pick-{{ $other->key }}" :href="route('assignments.grader', [$activity, $other->key, 'show' => $show])" :aria-current="$other->key === $participant ? 'page' : null">{{ $other->name }}</flux:menu.item>
                    @endforeach
                </flux:menu>
            </flux:dropdown>
            <flux:button icon="chevron-right" :disabled="$after === null" :href="$after === null ? null : route('assignments.grader', [$activity, $after, 'show' => $show])" :aria-label="__('Next student')" />
            <flux:select wire:model.live="show" size="sm" class="w-auto!" :aria-label="__('Which students to go through')">
                @foreach (SubmissionList::filters($assignment) as $value => $label)
                    <option value="{{ $value }}">{{ $label }}</option>
                @endforeach
            </flux:select>
        </nav>
    </header>

    @if (session('status'))
        <x-auth-session-status class="mx-4 mt-3" :status="session('status')" />
    @endif

    <main id="main" tabindex="-1" class="flex min-h-0 flex-1 flex-col outline-none lg:flex-row">
        {{-- "relative" keeps text for screen readers inside the scroll areas, or the whole page would scroll too. --}}
        <section aria-label="{{ __('Submission') }}" class="relative min-w-0 flex-1 space-y-6 p-4 lg:overflow-y-auto lg:p-6">
            <div class="flex flex-wrap items-center gap-3">
                @unless ($assignment->hidesNames())
                    <x-avatar :user="$row->student" />
                @endunless
                <h1 class="text-2xl/7 font-bold wrap-anywhere">{{ $row->name }}</h1>
                @if ($row->group)
                    <x-badge>{{ $row->group->name }}</x-badge>
                @endif
                @include('livewire.assignments.status')
            </div>

            @if ($remaining && $submission)
                <p class="text-muted">{{ $remaining[0] }}</p>
            @endif

            @if ($submission === null)
                <x-empty-state icon="document" :title="__('No submission')">{{ __('You can still give a grade and feedback.') }}</x-empty-state>
            @else
                @if ($latest?->isNot($submission))
                    <x-alert tone="warning">
                        {{ __('The student has sent a newer version.') }}
                        <a href="{{ route('assignments.mark', $latest) }}" class="font-bold underline">{{ __('Open the newest version') }}</a>
                    </x-alert>
                @endif

                <x-card class="space-y-4">
                    <h2 class="text-xl/6 font-bold">{{ $this->versions->count() > 1 ? __('Version :number', ['number' => $submission->number]) : __('Submitted work') }}</h2>
                    @include('livewire.assignments.version', ['version' => $submission, 'dates' => $row->dates])

                    @foreach ($submission->files->where('collection', 'work') as $file)
                        @if (str_starts_with($file->mime, 'image/') || $file->mime === 'application/pdf')
                            <details wire:key="preview-{{ $file->id }}" @if ($loop->first) open @endif wire:ignore.self>
                                <summary class="cursor-pointer text-accent-content wrap-anywhere">{{ __('Preview of :name', ['name' => $file->name]) }}</summary>
                                @if ($file->mime === 'application/pdf')
                                    <iframe src="{{ route('files.show', $file) }}" title="{{ $file->name }}" loading="lazy" class="mt-2 h-[75vh] w-full rounded-md border border-line"></iframe>
                                @else
                                    <img src="{{ route('files.show', $file) }}" alt="{{ $file->name }}" loading="lazy" class="mt-2 max-w-full rounded-md border border-line">
                                @endif
                            </details>
                        @endif
                    @endforeach
                </x-card>

                @foreach ($this->versions->except($submission->id) as $version)
                    <details wire:key="version-{{ $version->id }}" class="rounded-md border border-line bg-surface p-4">
                        <summary class="cursor-pointer font-bold">{{ __('Version :number', ['number' => $version->number]) }}</summary>
                        <div class="mt-4">@include('livewire.assignments.version', ['dates' => $row->dates])</div>
                    </details>
                @endforeach

                <x-card>
                    <h2 class="mb-2 text-xl/6 font-bold">{{ __('Submission comments') }}</h2>
                    <livewire:assignments.submission-comments :submission="$submission" :key="'comments-'.$submission->id" />
                </x-card>
            @endif
        </section>

        <section aria-label="{{ __('Grading') }}" class="flex w-full shrink-0 flex-col border-t border-line bg-surface lg:w-[28rem] lg:border-s lg:border-t-0">
            @if ($submission === null || $latest->is($submission))
                <form wire:submit="save" x-on:input="dirty = true" x-on:submit="dirty = false" class="flex min-h-0 flex-1 flex-col">
                    <div class="relative flex-1 space-y-6 p-4 lg:overflow-y-auto">
                        <flux:error name="submission" class="mt-0!" />

                        <div class="flex flex-wrap items-center gap-3">
                            <h2 class="text-xl/6 font-bold">{{ __('Grade') }}</h2>
                            @if ($row->holds())
                                <x-badge>{{ __('Hidden from the student') }}</x-badge>
                            @else
                                <x-badge :tone="$this->item->is_visible ? 'success' : 'neutral'">{{ $this->item->is_visible ? __('Released') : __('Hidden from the student') }}</x-badge>
                            @endif
                        </div>

                        @if ($frozen)
                            <x-alert tone="warning">
                                @if ($assignment->workflow && ! in_array($row->state(), $states, true))
                                    {{ __('This mark is already being reviewed or released. Only a teacher can change it.') }}
                                @else
                                    {{ __('This grade was locked or changed in the gradebook. Clear that there to change it here.') }}
                                @endif
                                @if ($row->points() !== null)
                                    <strong class="block">{{ __('Grade: :grade', ['grade' => Scales::format($this->item, $row->points())]) }}</strong>
                                @endif
                            </x-alert>
                        @elseif ($this->form)
                            @include('livewire.assignments.pick-criteria', ['form' => $this->form])
                        @elseif ($this->item->type === 'scale')
                            <flux:select wire:model="points" :label="__('Grade')">
                                <option value="">{{ __('No grade') }}</option>
                                @foreach ($this->item->scale->words as $word)
                                    <option value="{{ $loop->iteration }}">{{ $word }}</option>
                                @endforeach
                            </flux:select>
                        @elseif ($isValue)
                            <flux:input type="number" min="0" :max="(float) $this->item->max_points" step="0.01" wire:model="points" :label="__('Grade out of :max', ['max' => (float) $this->item->max_points])" />
                            @if ($assignment->grading_method !== 'simple')
                                <p class="text-sm text-muted">{{ __('The rubric or marking guide is not ready yet, so you give a plain grade.') }}</p>
                            @endif
                        @endif

                        @unless ($frozen)
                            @if ($assignment->feedback_comments)
                                <x-markdown-editor wire:model="feedback" :label="__('Feedback comments')" rows="6" />
                            @endif

                            @if ($assignment->feedback_files)
                                @include('livewire.assignments.saved-files', ['files' => $feedbackFiles, 'label' => __('Feedback files')])
                                <div wire:key="add-files-{{ $feedbackFiles->count() }}">
                                    <x-file-input wire:model="uploads" multiple :label="__('Add feedback files')" />
                                </div>
                                @include('livewire.assignments.uploads')
                            @endif

                            @if ($row->group && $assignment->team_submission && ! $row->holds())
                                <flux:checkbox wire:model="wholeGroup" :label="__('Give this grade and feedback to the whole group')" />
                            @endif

                            @if ($assignment->workflow)
                                <flux:select wire:model="state" :label="__('Marking state')" :description="__('The student sees the grade once the state is Released.')">
                                    @foreach ($states as $option)
                                        <option value="{{ $option->value }}">{{ $option->label() }}</option>
                                    @endforeach
                                </flux:select>
                            @endif
                        @endunless

                        @if ($markers->isNotEmpty())
                            <flux:select wire:model="markerId" :label="__('Marker')">
                                <option value="">{{ __('Nobody chosen') }}</option>
                                @foreach ($markers as $marker)
                                    <option value="{{ $marker->id }}">{{ $marker->name }}</option>
                                @endforeach
                            </flux:select>
                        @endif

                        @if ($submission)
                            <div class="space-y-3 border-t border-line pt-4">
                                <h2 class="font-bold">{{ __('Another attempt') }}</h2>
                                @if ($returned)
                                    <p>{{ __('Returned. Waiting for the student to send it again.') }}</p>
                                    <x-markdown :text="$returnNote" />
                                @elseif (! $attemptsLeft)
                                    <p class="text-muted">{{ __('No attempts are left for this student.') }}</p>
                                @else
                                    @can('reopen', $submission)
                                        <flux:modal.trigger name="return-work">
                                            <flux:button>{{ __('Return for another try') }}</flux:button>
                                        </flux:modal.trigger>
                                    @endcan
                                @endif
                            </div>
                        @endif
                    </div>

                    <div class="sticky bottom-0 flex flex-wrap gap-2 border-t border-line bg-surface p-4">
                        <flux:button type="submit" variant="primary" wire:loading.attr="disabled" wire:target="uploads, save">{{ __('Save changes') }}</flux:button>
                        @if ($this->next)
                            <flux:button wire:click="save(true)" x-on:click="dirty = false" wire:loading.attr="disabled" wire:target="uploads, save">{{ __('Save and show next') }}</flux:button>
                        @endif
                    </div>
                </form>
            @else
                <p class="p-4 text-muted">{{ __('Only the newest version can be graded.') }}</p>
            @endif
        </section>
    </main>

    <flux:modal name="return-work" class="w-full max-w-xl">
        <form wire:submit="returnWork" class="space-y-6">
            <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ __('Return for another try') }}</h2>
            <x-markdown-editor wire:model="note" :label="__('What should the student change?')" :description="__('The student sees this at once. A grade already saved stays until you replace it.')" rows="6" />
            <x-datetime-input wire:model="until" :label="__('New deadline for this student')" :description="$row->dates->closes?->isPast() ? __('Needed, because the assignment is closed.') : __('Optional.')" />
            <flux:button type="submit" variant="primary">{{ __('Return work') }}</flux:button>
        </form>
    </flux:modal>
</div>
