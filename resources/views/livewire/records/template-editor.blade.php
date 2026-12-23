<div class="space-y-6">
    @include('livewire.resources.activity-header', ['here' => __('Templates')])

    <h2 class="text-2xl/7 font-bold">{{ __('Templates') }}</h2>
    <p>{{ __('Noodle shows every field with its name. To arrange entries your own way, write a layout in Markdown. Empty a box to go back to the automatic layout.') }}</p>

    <form wire:submit="save" class="space-y-6">
        <x-card class="space-y-6">
            <div>
                <p class="font-semibold text-ink">{{ __('Write these where the answer should appear') }}</p>
                <ul class="mt-2 flex flex-wrap gap-2">
                    @foreach ([...$fields->map(fn ($field) => "[[{$field->name}]]"), '##author##', '##added##', '##changed##'] as $tag)
                        <li><code class="rounded-sm bg-sunk-strong px-2 py-1 text-sm text-ink">{{ $tag }}</code></li>
                    @endforeach
                </ul>
            </div>
            <flux:textarea wire:model="list_template" :label="__('List view template')" :description="__('Repeated for each entry in the list.')" rows="10" class="font-mono" />
            <flux:textarea wire:model="single_template" :label="__('Single view template')" rows="10" class="font-mono" />
        </x-card>
        <div class="flex flex-wrap gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            @if ($fields->isNotEmpty())
                <flux:button wire:click="insertExample" wire:confirm="{{ __('Replace the text in both boxes with all fields?') }}">{{ __('Fill in all fields') }}</flux:button>
            @endif
        </div>
    </form>

    @if ($sample)
        @foreach (['list_template' => __('List view, as saved'), 'single_template' => __('Single view, as saved')] as $template => $heading)
            @if ($activity->recordSet->{$template} !== null)
                <section class="space-y-2">
                    <h3 class="text-xl/6 font-bold">{{ $heading }}</h3>
                    <x-card class="reading">{{ App\Records\Templates::render($activity->recordSet->{$template}, $fields, $sample) }}</x-card>
                </section>
            @endif
        @endforeach
    @endif
</div>
