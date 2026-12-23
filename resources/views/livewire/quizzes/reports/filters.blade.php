{{-- Which people and columns the table shows. more: extra columns [value => label]. switches: extra checkboxes [property => label]. --}}
<x-form-section :title="__('What to include in the report')" :open="false">
    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <flux:select wire:model.live="who" :label="__('Attempts from')">
            <option value="with">{{ __('Enrolled students who attempted the quiz') }}</option>
            <option value="without">{{ __('Enrolled students who have not attempted the quiz') }}</option>
            <option value="either">{{ __('Enrolled students, with or without an attempt') }}</option>
            <option value="all">{{ __('Everyone who attempted the quiz') }}</option>
        </flux:select>
        <flux:select wire:model.live="state" :label="__('Attempts that are')" :disabled="$who === 'without'">
            <option value="">{{ __('In any state') }}</option>
            <option value="finished">{{ __('Finished') }}</option>
            <option value="in_progress">{{ __('In progress') }}</option>
            <option value="overdue">{{ __('Overdue') }}</option>
            <option value="abandoned">{{ __('Never submitted') }}</option>
        </flux:select>
        <flux:select wire:model.live="size" :label="__('Attempts on each page')">
            @foreach ([10, 30, 50, 100] as $option)
                <option value="{{ $option }}">{{ $option }}</option>
            @endforeach
        </flux:select>
        @unless ($quiz->grading_method === \App\Enums\GradingMethod::Average)
            <label class="inline-flex items-start gap-2 sm:col-span-2 lg:col-span-3"><input type="checkbox" class="mt-1 size-4" wire:model.live="counted"> {{ __('Only the attempt that counts for each student (:method)', ['method' => $quiz->grading_method->label()]) }}</label>
        @endunless
    </div>

    <fieldset class="mt-4">
        <legend class="mb-2">{{ __('Columns to show') }}</legend>
        <div class="flex flex-wrap gap-x-5 gap-y-2">
            @foreach ([
                'email' => __('Email address'), 'state' => __('State'), 'started' => __('Started on'), 'completed' => __('Completed on'),
                'duration' => __('Time taken'), 'grade' => __('Grade'),
            ] + ($more ?? []) as $value => $label)
                <label class="inline-flex items-center gap-2"><input type="checkbox" class="size-4" wire:model.live="columns" value="{{ $value }}"> {{ $label }}</label>
            @endforeach
            @foreach ($switches ?? [] as $property => $label)
                <label class="inline-flex items-center gap-2"><input type="checkbox" class="size-4" wire:model.live="{{ $property }}"> {{ $label }}</label>
            @endforeach
        </div>
    </fieldset>
</x-form-section>

<div class="my-4 space-y-2">
    <x-initials-bar :label="__('First name')" wire:model.live="first" />
    <x-initials-bar :label="__('Last name')" wire:model.live="last" />
</div>

<div class="mb-3 flex flex-wrap items-center justify-between gap-3">
    <p role="status" class="font-semibold">{{ trans_choice('{0}Nothing to show|{1}1 row|[2,*]:count rows', $people->total()) }}</p>
    @if ($people->isNotEmpty())
        <flux:dropdown align="end">
            <flux:button icon="arrow-down-tray" icon:trailing="chevron-down">{{ __('Download') }}</flux:button>
            <flux:menu>
                @foreach (['csv', 'xlsx'] as $format)
                    <flux:menu.item wire:click="downloadTable('{{ $format }}')">{{ __(\App\People\Download::FORMATS[$format]) }}</flux:menu.item>
                @endforeach
            </flux:menu>
        </flux:dropdown>
    @endif
</div>
