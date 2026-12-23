@use('App\Assignments\AssignmentType')
@use('App\Files\AllowedFile')
@use('App\Enums\SubmissionStatus')

{{-- The student's own work: buttons, the form, the status table, feedback and earlier attempts. Data comes from AssignmentHome. --}}
@php
    $current = $this->current;
    $line = 'grid gap-1 px-4 py-3 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-4';
    $hasDraft = $current?->status === SubmissionStatus::Draft && ! $current->isEmpty();
    $open = $editing && ($canWrite || $canSendAgain) && ! $teamProblem && $takesWork;
    $remaining = $dates->remaining($returned ? null : $sent);
    $types = AssignmentType::extensions($assignment->file_types);
    $results = $feedback ? $resultsOf($sent ?? $current) : collect();
    $size = min(array_filter([$assignment->max_file_mb, AllowedFile::limit($this->activity->course)]));
@endphp

@if ($teamProblem)
    <x-alert tone="warning">{{ $teamProblem }}</x-alert>
@endif
@if ($current?->locked)
    <x-alert tone="warning">{{ __('Your teacher has locked your work, so you cannot change it.') }}</x-alert>
@elseif ($dates->notOpenYet())
    <x-alert>{{ __('You can hand in work from') }} <x-datetime :value="$dates->opens" />.</x-alert>
@endif
@if ($waitingFor?->isNotEmpty())
    <x-alert>{{ __('These members of your group still have to submit: :names', ['names' => $waitingFor->join(', ')]) }}</x-alert>
@endif

@if ($returned && $returnNote !== '')
    <section aria-labelledby="return-note" class="rounded-md border border-warning-line bg-warning-soft p-4">
        <h2 id="return-note" class="mb-2 font-bold">{{ __('What to change') }}</h2>
        <x-markdown :text="$returnNote" />
    </section>
@endif

<flux:error name="submission" class="mt-0!" />

@if ($open)
    <x-card>
        <form wire:key="{{ $sendingAgain ? 'send-again' : 'draft' }}" wire:submit="{{ $sendingAgain ? 'sendAgain' : 'saveDraft' }}" class="space-y-6">
            <h2 class="text-2xl/7 font-bold">{{ $sendingAgain ? __('Newer version') : __('Your submission') }}</h2>

            @if ($sendingAgain)
                <p>{{ __('This replaces what you sent before.') }}</p>
            @endif

            @if ($assignment->accepts_text)
                <x-markdown-editor wire:model="body" :label="__('Online text')" rows="12"
                    :description="$assignment->word_limit ? __('Up to :limit words.', ['limit' => $assignment->word_limit]) : null" />
            @endif

            @if ($assignment->accepts_files)
                @if (! $sendingAgain)
                    @include('livewire.assignments.saved-files', ['files' => $this->workFiles(), 'label' => __('Saved files')])
                @elseif ($this->workFiles()->isNotEmpty())
                    <flux:checkbox.group wire:model="keep" :label="__('Files you sent before')" :description="__('Untick a file to leave it out of the newer version.')">
                        @foreach ($this->workFiles() as $file)
                            <flux:checkbox wire:key="keep-{{ $file->id }}" :value="$file->id" :label="$file->name" />
                        @endforeach
                    </flux:checkbox.group>
                @endif
                <div wire:key="add-files-{{ $this->workFiles()->count() }}">
                    <x-file-input wire:model="uploads" multiple :label="__('File submissions')"
                        :description="trans_choice('{1}1 file, up to :size MB.|[2,*]Up to :count files of :size MB each.', $assignment->max_files, ['size' => $size]).($types ? ' '.__('Types: :types.', ['types' => implode(', ', $types)]) : '')" />
                </div>
                @include('livewire.assignments.uploads')
            @endif

            @if ($assignment->require_statement && ($sendingAgain || ! $assignment->require_submit))
                @include('livewire.assignments.statement')
            @endif

            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary" wire:loading.attr="disabled" wire:target="uploads, saveDraft, sendAgain">
                    {{ $sendingAgain ? __('Submit assignment') : __('Save changes') }}
                </flux:button>
                <flux:button wire:click="cancelEditing">{{ __('Cancel') }}</flux:button>
            </div>

            @if ($assignment->require_submit && ! $sendingAgain)
                <p class="text-sm text-muted">{{ $team ? __('Your group can see and change a draft. Staff see only that there is one until it is submitted.') : __('Only you can open a draft. Staff see only that there is one until you submit it.') }}</p>
            @endif
        </form>
    </x-card>
@elseif ($takesWork && ! $teamProblem && ($canWrite || $canSendAgain))
    <div class="flex flex-wrap gap-2">
        @if ($canWrite && ($current === null || $current->isEmpty()))
            <flux:button variant="primary" wire:click="startEditing">{{ __('Add submission') }}</flux:button>
        @elseif ($canWrite)
            @if ($hasDraft && $assignment->require_submit && ! in_array(auth()->id(), $current->confirmed_by ?? [], true))
                <flux:modal.trigger name="submit-work">
                    <flux:button variant="primary">{{ __('Submit assignment') }}</flux:button>
                </flux:modal.trigger>
            @endif
            <flux:button wire:click="startEditing">{{ __('Edit submission') }}</flux:button>
            <flux:modal.trigger name="remove-work">
                <flux:button>{{ __('Remove submission') }}</flux:button>
            </flux:modal.trigger>
        @elseif ($canSendAgain)
            <flux:button wire:click="startAgain">{{ __('Send a newer version') }}</flux:button>
        @endif
    </div>
@endif

<section aria-labelledby="submission-status" class="space-y-3">
    <h2 id="submission-status" class="text-2xl/7 font-bold">{{ __('Submission status') }}</h2>

    <dl class="divide-y divide-line overflow-hidden rounded-md border border-line bg-surface">
        @if ($team)
            <div class="{{ $line }}">
                <dt class="font-bold">{{ __('Group') }}</dt>
                <dd>{{ $team->name }}</dd>
            </div>
        @endif
        @if (($current->number ?? 1) > 1 || $dates->maxAttempts !== null)
            <div class="{{ $line }}">
                <dt class="font-bold">{{ __('Attempt number') }}</dt>
                <dd>{{ $dates->maxAttempts === null ? $current->number : __(':number of :max', ['number' => $current->number ?? 1, 'max' => $dates->maxAttempts]) }}</dd>
            </div>
        @endif
        <div @class([$line, 'bg-success-soft text-success' => $sent && ! $returned])>
            <dt class="font-bold">{{ __('Submission status') }}</dt>
            <dd class="flex flex-wrap items-center gap-2">
                @if ($returned)
                    {{ __('Returned for another try') }}
                @elseif ($sent)
                    {{ __('Submitted for grading') }}
                    @if ($sent->isLate($dates))
                        <x-badge tone="warning">{{ __('Late') }}</x-badge>
                    @endif
                @elseif ($hasDraft)
                    {{ __('Draft (not submitted)') }}
                @else
                    {{ $takesWork ? __('Not submitted') : __('Nothing to hand in here') }}
                @endif
            </dd>
        </div>
        <div @class([$line, 'bg-success-soft text-success' => $marked])>
            <dt class="font-bold">{{ __('Grading status') }}</dt>
            <dd>{{ $marked || ($feedback && ! $sent) ? __('Graded') : __('Not graded') }}</dd>
        </div>
        @if ($remaining)
            <div @class([$line, 'bg-danger-soft text-danger' => $remaining[1] === 'danger', 'bg-success-soft text-success' => $remaining[1] === 'success'])>
                <dt class="font-bold">{{ __('Time remaining') }}</dt>
                <dd>{{ $remaining[0] }}</dd>
            </div>
        @endif
        @if ($dates->extended)
            <div class="{{ $line }}">
                <dt class="font-bold">{{ __('Extension due date') }}</dt>
                <dd><x-datetime :value="$dates->extended" /></dd>
            </div>
        @endif
        @if ($sent && ! $returned)
            <div class="{{ $line }}">
                <dt class="font-bold">{{ __('Received') }}</dt>
                <dd><x-datetime :value="$sent->submitted_at" /></dd>
            </div>
        @endif
        @php($shown = $current && $current->status === SubmissionStatus::Draft ? $current : $sent)
        @if ($shown?->modified_at && ! $shown->isEmpty())
            <div class="{{ $line }}">
                <dt class="font-bold">{{ __('Last modified') }}</dt>
                <dd><x-datetime :value="$shown->modified_at" /></dd>
            </div>
        @endif
        @if ($shown && filled($shown->body))
            <div class="{{ $line }}">
                <dt class="font-bold">{{ __('Online text') }}</dt>
                <dd class="min-w-0"><x-markdown :text="$shown->body" class="wrap-anywhere" /></dd>
            </div>
        @endif
        @if ($shown && $shown->files->where('collection', 'work')->isNotEmpty())
            <div class="{{ $line }}">
                <dt class="font-bold">{{ __('File submissions') }}</dt>
                <dd class="min-w-0"><x-file-list :files="$shown->files->where('collection', 'work')" /></dd>
            </div>
        @endif
        @if ($shown)
            <div class="{{ $line }}">
                <dt class="font-bold">{{ __('Submission comments') }}</dt>
                <dd class="min-w-0"><livewire:assignments.submission-comments :submission="$shown" :key="'comments-'.$shown->id" /></dd>
            </div>
        @endif
    </dl>
</section>

@if ($feedback)
    <section aria-labelledby="feedback" class="space-y-3">
        <h2 id="feedback" class="text-2xl/7 font-bold">{{ __('Feedback') }}</h2>
        @include('livewire.assignments.feedback', ['mark' => $feedback, 'work' => $sent ?? $current, 'results' => $results])
    </section>
@endif

@if ($form && $results->isEmpty() && $form->allows('preview'))
    <details class="rounded-md border border-line bg-surface p-4">
        <summary class="cursor-pointer font-bold">{{ __('How your work will be graded') }}</summary>
        <div class="mt-4">@include('livewire.assignments.criteria', ['forStaff' => false, 'results' => collect()])</div>
    </details>
@endif

@foreach ($returned ? $this->versions : $this->versions->skip(1) as $version)
    @if ($loop->first)
        <h2 class="text-2xl/7 font-bold">{{ __('Previous attempts') }}</h2>
    @endif
    <details wire:key="version-{{ $version->id }}" class="rounded-md border border-line bg-surface p-4">
        <summary class="cursor-pointer font-bold">{{ __('Attempt :number', ['number' => $version->number]) }}</summary>
        <div class="mt-4 space-y-4">
            @include('livewire.assignments.version')
            @if ($marks->has($version->id))
                <h3 class="font-bold">{{ __('Feedback') }}</h3>
                @include('livewire.assignments.feedback', ['mark' => $marks->get($version->id), 'work' => $version, 'results' => $resultsOf($version)])
            @endif
        </div>
    </details>
@endforeach

<flux:modal name="submit-work" class="w-full max-w-lg">
    <form wire:submit="submit" class="space-y-6">
        <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ __('Submit assignment') }}</h2>
        <p>{{ __('After this you cannot edit this version. Do you want to hand in your work for grading?') }}</p>
        @if ($assignment->require_statement)
            @include('livewire.assignments.statement')
        @endif
        <flux:error name="body" />
        <flux:error name="uploads" />
        <div class="flex justify-end gap-2">
            <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
            <flux:button type="submit" variant="primary">{{ __('Submit assignment') }}</flux:button>
        </div>
    </form>
</flux:modal>

<flux:modal name="remove-work" class="w-full max-w-lg">
    <form wire:submit="removeWork" class="space-y-6">
        <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ __('Remove submission?') }}</h2>
        <p>{{ __('Your text and files are deleted. This cannot be undone.') }}</p>
        <div class="flex justify-end gap-2">
            <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
            <flux:button type="submit" variant="danger">{{ __('Remove submission') }}</flux:button>
        </div>
    </form>
</flux:modal>
