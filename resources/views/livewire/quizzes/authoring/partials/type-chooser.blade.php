{{--
    "Choose a question type". Open it with $dispatch('choose-type', { url: '...' }); url gets ?type=... or &type=... at the end.
    A list of radio buttons, so arrow keys work and each description is read out.
--}}
@use('App\Enums\QuestionType')
<flux:modal name="question-type" class="w-full max-w-3xl">
    <form
        x-data="{ url: '', type: 'single_choice' }"
        x-on:choose-type.window="url = $event.detail.url; $flux.modal('question-type').show()"
        x-on:submit.prevent="Livewire.navigate(url + (url.includes('?') ? '&' : '?') + 'type=' + type)"
        class="space-y-4"
    >
        <flux:heading level="2" size="lg">{{ __('Choose a question type') }}</flux:heading>

        <div class="grid gap-4 md:grid-cols-2">
            <fieldset class="max-h-96 overflow-y-auto rounded-md border border-line p-1">
                <legend class="sr-only">{{ __('Question types') }}</legend>
                @foreach (QuestionType::choosable() as $choice)
                    @if ($choice === QuestionType::Description)
                        <p class="px-3 pt-3 pb-1 text-sm font-semibold">{{ __('Other') }}</p>
                    @endif
                    <label class="flex min-h-10 cursor-pointer items-center gap-3 rounded-sm px-3 py-1.5 hover:bg-sunk-strong has-checked:bg-accent-soft">
                        <input type="radio" name="question-type" value="{{ $choice->value }}" x-model="type" x-on:dblclick="$el.form.requestSubmit()" class="size-4 accent-(--color-accent)" aria-describedby="about-{{ $choice->value }}">
                        <flux:icon :name="$choice->icon()" variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                        {{ $choice->label() }}
                    </label>
                @endforeach
            </fieldset>

            <div class="rounded-md bg-sunk p-4">
                @foreach (QuestionType::choosable() as $choice)
                    <p id="about-{{ $choice->value }}" x-show="type === '{{ $choice->value }}'" @if (! $loop->first) x-cloak @endif>{{ $choice->summary() }}</p>
                @endforeach
            </div>
        </div>

        <div class="flex justify-end gap-2">
            <flux:modal.close>
                <flux:button>{{ __('Cancel') }}</flux:button>
            </flux:modal.close>
            <flux:button type="submit" variant="primary">{{ __('Add') }}</flux:button>
        </div>
    </form>
</flux:modal>
