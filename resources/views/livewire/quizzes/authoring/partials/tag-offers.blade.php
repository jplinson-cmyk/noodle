{{-- Tags already in use that fit what is being typed in the comma list `tags`. allTags: Bank::tags(). --}}
@if ($allTags->isNotEmpty())
    <div
        class="mt-2 flex flex-wrap items-center gap-2 text-sm"
        role="group"
        aria-label="{{ __('Tags already in use') }}"
        x-data="{
            all: @js($allTags),
            get parts() { return ($wire.tags ?? '').split(',').map((tag) => tag.trim().toLowerCase()) },
            get typed() { return this.all.includes(this.parts.at(-1)) ? '' : this.parts.at(-1) },
            get offers() { return this.all.filter((tag) => ! this.parts.includes(tag) && tag.includes(this.typed)).slice(0, 12) },
            take(tag) { $wire.tags = [...this.parts.slice(0, this.typed ? -1 : undefined).filter(Boolean), tag].join(', ') },
        }"
        x-show="offers.length"
    >
        <span class="text-muted">{{ __('In use:') }}</span>
        <template x-for="tag in offers" :key="tag">
            <button type="button" class="rounded-full border border-line-strong bg-surface px-3 py-1 hover:bg-sunk-strong" x-on:click="take(tag)" x-bind:aria-label="@js(__('Add tag')) + ' ' + tag" x-text="tag"></button>
        </template>
    </div>
@endif
