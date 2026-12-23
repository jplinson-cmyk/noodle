@use('App\Grades\Scales')
@use('App\Livewire\Assignments\SubmissionList')
@use('App\Support\Markdown')
@use('Illuminate\Support\Str')

@php
    $ariaSort = fn (string $column) => $sort === $column ? ($direction === 'desc' ? 'descending' : 'ascending') : 'none';
    $hidden = $assignment->hidesNames();
    $typing = $quick && ! $quickOff;
    $withGroups = ! $hidden && $page->getCollection()->contains(fn ($row) => $row->group !== null);
    $canWork = $assignment->accepts_text || $assignment->accepts_files;
    $plain = fn (string $text, int $limit) => Str::limit(Str::squish(html_entity_decode(strip_tags(Markdown::render($text)), ENT_QUOTES)), $limit);
@endphp

<div class="space-y-4">
    @include('livewire.activities.header', ['heading' => __('Submissions')])

    <div class="flex flex-wrap items-center gap-2">
        @if ($next !== null)
            <flux:button variant="primary" :href="route('assignments.grader', [$activity, $next])">{{ __('Grade') }}</flux:button>
        @endif
        @if ($this->rows->isNotEmpty())
            <flux:dropdown>
                <flux:button icon:trailing="chevron-down">{{ __('Actions') }}</flux:button>
                <flux:menu>
                    @if ($downloadable)
                        <flux:menu.item icon="arrow-down-tray" :href="route('assignments.download', [$activity, 'left' => $active ? null : 1])">{{ __('Download all submissions') }}</flux:menu.item>
                    @endif
                    <flux:menu.item icon="arrow-down-tray" :href="route('assignments.download', [$activity, 'feedback' => 1, 'left' => $active ? null : 1])">{{ __('Download feedback files and grades') }}</flux:menu.item>
                    @if ($assignment->offline_worksheet)
                        <flux:menu.item icon="table-cells" wire:click="downloadWorksheet">{{ __('Download grading worksheet') }}</flux:menu.item>
                        @unless ($quickOff)
                            <flux:menu.item icon="arrow-up-tray" x-on:click="$flux.modal('worksheet').show()">{{ __('Upload grading worksheet') }}</flux:menu.item>
                        @endunless
                    @endif
                    <flux:menu.item icon="lock-closed" wire:click="changeAll('lock')" wire:confirm="{{ __('Stop every student here from changing their work?') }}">{{ __('Lock all submissions') }}</flux:menu.item>
                    <flux:menu.item icon="lock-open" wire:click="changeAll('unlock')" wire:confirm="{{ __('Let every student here change their work again?') }}">{{ __('Unlock all submissions') }}</flux:menu.item>
                    @if ($teaches && $hidden)
                        <flux:menu.item icon="eye" x-on:click="$flux.modal('reveal').show()">{{ __('Reveal student names') }}</flux:menu.item>
                    @endif
                </flux:menu>
            </flux:dropdown>
        @endif
    </div>

    <x-card class="flex flex-wrap items-center justify-between gap-4">
        @if ($hidden)
            <p>{{ __('Students are shown as numbers. Marks reach them after a teacher reveals the names.') }}</p>
        @elseif ($assignment->workflow)
            <p>{{ __('A student sees a mark once its marking state is Released.') }}</p>
        @elseif ($this->item->is_visible)
            <p>{{ __('Marks are released. Students see each new mark as soon as it is saved.') }}</p>
        @else
            <p>{{ trans_choice('{0}Marks are hidden from students until they are released.|{1}1 mark is saved and hidden from students.|[2,*]:count marks are saved and hidden from students.', $waiting) }}</p>
            @can('update', $this->item)
                <flux:modal.trigger name="release">
                    <flux:button>{{ __('Release marks') }}</flux:button>
                </flux:modal.trigger>
            @endcan
        @endif
    </x-card>

    @include('livewire.groups.picker', ['activity' => $activity])

    <div class="flex flex-wrap items-end gap-4">
        <flux:select wire:model.live="show" :label="__('Filter')" class="w-60">
            @foreach (SubmissionList::filters($assignment) as $value => $label)
                <option value="{{ $value }}">{{ $label }}@if ($value === 'to_mark') ({{ $toMark }})@endif</option>
            @endforeach
        </flux:select>
        @if ($assignment->allocation)
            <flux:select wire:model.live="allocated" :label="__('Marker')" class="w-48">
                <option value="">{{ __('Everyone') }}</option>
                <option value="none">{{ __('Nobody chosen') }}</option>
                @foreach ($markers as $marker)
                    <option value="{{ $marker->id }}">{{ $marker->name }}</option>
                @endforeach
            </flux:select>
        @endif
        <flux:select wire:model.live="perPage" :label="__('Students per page')" class="w-36">
            @foreach (['10', '20', '50', '100'] as $size)
                <option value="{{ $size }}">{{ $size }}</option>
            @endforeach
            <option value="all">{{ __('All') }}</option>
        </flux:select>
        @if ($quickOff)
            <p class="text-sm text-muted">{{ __('Quick grading is off because this assignment uses a rubric or marking guide.') }}</p>
        @else
            <x-toggle wire:model.live="quick" :label="__('Quick grading')" />
        @endif
        <x-toggle wire:model.live="active" :label="__('Only active enrolments')" />
        @unless ($hidden)
            <x-toggle wire:model.live="pictures" :label="__('Pictures')" />
        @endunless
    </div>

    @unless ($hidden)
        <x-initials-bar :label="__('First name')" wire:model.live="first" />
        <x-initials-bar :label="__('Last name')" wire:model.live="last" />
    @endunless

    @if ($page->isEmpty())
        <x-empty-state icon="clipboard-document-check" :title="match (true) {
            $this->rows->isEmpty() => __('No students in this course yet'),
            $show === 'to_mark' => __('Nothing needs marking'),
            default => __('Nobody matches'),
        }" />
    @else
        @include('livewire.assignments.submission-table')

        <flux:pagination :paginator="$page" />

        <x-sticky-footer>
            <div class="flex flex-wrap items-end gap-3">
                <p role="status" class="text-sm">{{ trans_choice('{0}Nobody selected|{1}1 selected|[2,*]:count selected', count($selected)) }}</p>
                <form wire:submit="applyToSelected" wire:confirm="{{ __('Change every selected student?') }}" class="flex flex-wrap items-end gap-2">
                    <div>
                        <flux:select wire:model="bulk" :aria-label="__('With selected students')" class="w-64">
                            <option value="">{{ __('With selected...') }}</option>
                            <option value="lock">{{ __('Prevent changes') }}</option>
                            <option value="unlock">{{ __('Allow changes') }}</option>
                            @unless ($hidden)
                                <option value="extend">{{ __('Grant extension') }}</option>
                            @endunless
                            <option value="draft">{{ __('Revert to draft') }}</option>
                            @if ($states)
                                <optgroup label="{{ __('Set marking state') }}">
                                    @foreach ($states as $state)
                                        <option value="state:{{ $state->value }}">{{ $state->label() }}</option>
                                    @endforeach
                                </optgroup>
                            @endif
                            @if ($assignment->allocation && $teaches)
                                <optgroup label="{{ __('Set marker') }}">
                                    <option value="marker:0">{{ __('Nobody') }}</option>
                                    @foreach ($markers as $marker)
                                        <option value="marker:{{ $marker->id }}">{{ $marker->name }}</option>
                                    @endforeach
                                </optgroup>
                            @endif
                        </flux:select>
                        <flux:error name="bulk" />
                    </div>
                    <flux:button type="submit">{{ __('Go') }}</flux:button>
                </form>
                @if ($selected)
                    <flux:button icon="arrow-down-tray" :href="route('assignments.download', [$activity, 'only' => implode(',', $selected), 'left' => $active ? null : 1])">{{ __('Download selected') }}</flux:button>
                @endif
                @if ($typing)
                    <flux:button variant="primary" wire:click="saveQuick" class="ms-auto">{{ __('Save all quick grading changes') }}</flux:button>
                @endif
            </div>
        </x-sticky-footer>
    @endif

    @unless ($hidden)
        <flux:modal name="extension" class="w-full max-w-md">
            <form wire:submit="saveExtension" class="space-y-6">
                <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ __('Grant extension') }}</h2>
                <p>{{ $extendingNames->join(', ') }}</p>
                <p class="text-muted">
                    {{ __('Normal deadline:') }} <x-datetime :value="$activity->due_at ?? $activity->closes_at" />
                </p>
                <x-datetime-input wire:model="until" :label="__('Extension due date')" :description="__('Leave empty to use the normal deadline.')" />
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </form>
        </flux:modal>
    @endunless

    @if ($teaches && ! $hidden && ! $assignment->workflow)
        <flux:modal name="release" class="w-full max-w-md">
            <div class="space-y-6">
                <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ __('Release marks?') }}</h2>
                <p>{{ trans_choice('{0}No marks are saved yet. Each mark you save from now on will show at once.|{1}1 student will see their mark and feedback and be told about it.|[2,*]:count students will see their mark and feedback and be told about it.', $waiting) }}</p>
                <flux:button variant="primary" wire:click="release">{{ __('Release marks') }}</flux:button>
            </div>
        </flux:modal>
    @endif

    @if ($hidden && $teaches)
        <flux:modal name="reveal" class="w-full max-w-md">
            <div class="space-y-6">
                <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ __('Reveal student names?') }}</h2>
                <p>{{ __('All staff will see whose work this is, and saved marks go to the gradebook. You cannot hide the names again.') }}</p>
                <flux:button variant="primary" wire:click="revealNames">{{ __('Reveal names') }}</flux:button>
            </div>
        </flux:modal>
    @endif

    @if ($assignment->offline_worksheet && ! $quickOff)
        <flux:modal name="worksheet" class="w-full max-w-md">
            <form wire:submit="importWorksheet" class="space-y-6">
                <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="text-xl/6 font-bold">{{ __('Upload grading worksheet') }}</h2>
                <p>{{ __('Only the Grade and Feedback comments columns are read. Rows you did not change are skipped.') }}</p>
                <x-file-input wire:model="worksheet" accept=".csv,text/csv" :label="__('CSV file')" :description="__('The worksheet you downloaded here, saved as CSV.')" />
                <flux:button type="submit" variant="primary" wire:loading.attr="disabled" wire:target="worksheet">{{ __('Save grades') }}</flux:button>
            </form>
        </flux:modal>
    @endif
</div>
