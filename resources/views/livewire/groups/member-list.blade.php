{{-- One of the two lists of people. Needs $heading, $find, $model, $people (by role), $empty and $counts. --}}
<section class="space-y-3" aria-label="{{ $heading }}">
    <h2 class="text-xl font-bold">{{ $heading }} ({{ $people->flatten()->count() }})</h2>

    <flux:input type="search" wire:model.live.debounce.300ms="{{ $find }}" :label="__('Search')" icon="magnifying-glass" />

    <div class="max-h-96 overflow-y-auto rounded-md border border-line bg-surface p-3">
        @forelse ($people as $role => $enrolments)
            <fieldset class="mb-3" wire:key="{{ $model }}-{{ $role }}">
                <legend class="mb-1 font-semibold">{{ $role }} ({{ $enrolments->count() }})</legend>
                @foreach ($enrolments as $enrolment)
                    <label class="flex items-center gap-2 rounded-sm px-1 py-1 hover:bg-sunk-strong" wire:key="{{ $model }}-{{ $enrolment->user_id }}">
                        <input type="checkbox" class="size-4" wire:model="{{ $model }}" value="{{ $enrolment->user_id }}">
                        <span class="min-w-0 wrap-anywhere">{{ $enrolment->user->name }} <span class="text-sm text-muted">{{ $enrolment->user->email }}</span></span>
                        @if ($counts->get($enrolment->user_id))
                            <span class="ms-auto shrink-0 text-sm text-muted">{{ trans_choice('{1}1 group|[2,*]:count groups', $counts[$enrolment->user_id]) }}</span>
                        @endif
                    </label>
                @endforeach
            </fieldset>
        @empty
            <p class="text-muted">{{ $empty }}</p>
        @endforelse
    </div>
</section>
