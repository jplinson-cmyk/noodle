{{-- Marking with a rubric or guide. Needs $form, $total and the component's $picks. --}}
<div class="space-y-6">
    @if (filled($form->description))
        <x-markdown :text="$form->description" />
    @endif

    @foreach ($form->criteria as $criterion)
        <fieldset wire:key="criterion-{{ $criterion->id }}" class="space-y-3 border-t border-line pt-4">
            <legend class="sr-only">{{ $criterion->title }}</legend>
            <p class="font-bold wrap-anywhere" aria-hidden="true">{{ $criterion->title }}</p>

            @if ($form->method === 'rubric')
                <div class="space-y-2">
                    @foreach ($criterion->levels as $level)
                        <label wire:key="level-{{ $level->id }}" class="flex cursor-pointer items-start gap-3 rounded-md border border-line p-3 text-sm has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent-content">
                            <input type="radio" class="mt-0.5 size-4 shrink-0" name="level-{{ $criterion->id }}" value="{{ $level->id }}" wire:model.live="picks.{{ $criterion->id }}.level">
                            <span class="min-w-0 flex-1 wrap-anywhere">{{ $level->body }}</span>
                            <span class="shrink-0 font-bold">{{ trans_choice('{1}:points point|[0,*]:points points', (float) $level->points, ['points' => (float) $level->points]) }}</span>
                        </label>
                    @endforeach
                </div>
                <flux:error name="picks.{{ $criterion->id }}" />
            @else
                @if (filled($criterion->marker_text))
                    <x-markdown :text="$criterion->marker_text" class="text-sm text-muted" />
                @endif
                <flux:field>
                    <flux:label>{{ __('Score out of :max', ['max' => (float) $criterion->max_points]) }}</flux:label>
                    <flux:input type="number" min="0" step="0.01" :max="(float) $criterion->max_points" wire:model.live.blur="picks.{{ $criterion->id }}.points" />
                    <flux:error name="picks.{{ $criterion->id }}" />
                </flux:field>
            @endif

            @if ($form->method === 'guide' || $form->allows('comments'))
                <flux:textarea wire:model="picks.{{ $criterion->id }}.comment" :label="__('Comment')" rows="2" maxlength="5000" />
                @if ($form->comments->isNotEmpty())
                    <select
                        class="w-full rounded-lg border border-line-strong bg-surface px-2 py-1.5 text-sm text-ink"
                        aria-label="{{ __('Add a saved comment to :criterion', ['criterion' => $criterion->title]) }}"
                        x-on:change="$wire.$set('picks.{{ $criterion->id }}.comment', (($wire.picks[{{ $criterion->id }}]?.comment ?? '') + ' ' + $event.target.value).trim(), false); $event.target.value = ''; dirty = true"
                    >
                        <option value="">{{ __('Add a saved comment') }}</option>
                        @foreach ($form->comments as $saved)
                            <option value="{{ $saved->body }}">{{ \Illuminate\Support\Str::limit($saved->body, 80) }}</option>
                        @endforeach
                    </select>
                @endif
            @endif
        </fieldset>
    @endforeach

    <p role="status" class="border-t border-line pt-4 font-bold">
        {{ $total === null ? __('Grade: not complete yet') : __('Grade: :points out of :max', ['points' => $total, 'max' => (float) $this->item->max_points]) }}
    </p>
</div>
