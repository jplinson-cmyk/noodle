@use('App\Grades\Scales')

<div class="space-y-4">
    @include('livewire.grades.partials.header')
    @include('livewire.grades.partials.menu')

    <form class="max-w-3xl space-y-4" x-on:submit.prevent>
        @include('livewire.grades.partials.group')

        <x-form-section :title="__('Grade items to include')" open>
            @if ($choices->isEmpty())
                <p class="pb-4 text-muted">{{ __('Nothing to grade yet.') }}</p>
            @else
                <div class="space-y-2 pb-4">
                    @foreach ($choices as $choice)
                        <flux:checkbox wire:model.live="items" value="{{ $choice->id }}" :label="$choice->displayTitle()" />
                    @endforeach
                </div>
            @endif
        </x-form-section>

        <x-form-section :title="__('Format')" open>
            <div class="space-y-6 pb-4">
                <flux:checkbox wire:model.live="feedback" :label="__('Include feedback')" />
                <flux:select wire:model.live="display" :label="__('Show grades as')">
                    @foreach (Scales::displays() as $key => $label)
                        <option value="{{ $key }}">{{ $label }}</option>
                    @endforeach
                </flux:select>
                <flux:select wire:model.live="decimals" :label="__('Decimal places')">
                    @foreach (range(0, 5) as $number)
                        <option value="{{ $number }}">{{ $number }}</option>
                    @endforeach
                </flux:select>
                <flux:select wire:model.live="separator" :label="__('Separator')">
                    <option value="comma">{{ __('Comma') }}</option>
                    <option value="semicolon">{{ __('Semicolon') }}</option>
                    <option value="tab">{{ __('Tab') }}</option>
                </flux:select>
            </div>
        </x-form-section>

        <p class="text-sm text-muted">{{ __('The file opens in Excel, LibreOffice and Google Sheets. It holds students who are active in the course.') }}</p>
        <flux:button :href="$url" variant="primary" icon="arrow-down-tray">{{ __('Download') }}</flux:button>
    </form>
</div>
