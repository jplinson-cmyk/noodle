<div class="space-y-4" x-data x-on:wiki-result.window="$nextTick(() => document.getElementById('wiki-result')?.focus())">
    @if ($errors->hasAny(['version', 'body']))
        <x-alert tone="danger" role="alert">{{ $errors->first('version') ?: $errors->first('body') }}</x-alert>
    @endif

    @if ($old)
        <section id="wiki-result" tabindex="-1" aria-labelledby="wiki-result-title" class="space-y-3">
            <h3 id="wiki-result-title" class="text-xl font-bold text-ink">{{ __('Version :number', ['number' => $old->number]) }}</h3>
            <p class="text-sm text-muted">{{ $old->user->name }}, <x-datetime :value="$old->created_at" /></p>
            <x-card><div class="reading">{{ $oldHtml }}</div></x-card>
        </section>
    @elseif ($changes !== null)
        <section id="wiki-result" tabindex="-1" aria-labelledby="wiki-result-title" class="space-y-3">
            <h3 id="wiki-result-title" class="text-xl font-bold text-ink">{{ __('From version :from to version :to', ['from' => $compared[0], 'to' => $compared[1]]) }}</h3>
            @if (collect($changes)->every(fn ($line) => $line[0] === 'same'))
                <p>{{ __('These two versions are the same.') }}</p>
            @endif
            <x-card class="overflow-x-auto font-mono text-sm">
                @foreach ($changes as [$kind, $line])
                    @if ($kind === 'removed')
                        <del class="block bg-danger-soft whitespace-pre-wrap text-danger no-underline wrap-anywhere"><span aria-hidden="true">&minus; </span><span class="sr-only">{{ __('Removed:') }} </span>{{ $line }}</del>
                    @elseif ($kind === 'added')
                        <ins class="block bg-success-soft whitespace-pre-wrap text-success no-underline wrap-anywhere"><span aria-hidden="true">+ </span><span class="sr-only">{{ __('Added:') }} </span>{{ $line }}</ins>
                    @else
                        <div class="whitespace-pre-wrap wrap-anywhere"><span aria-hidden="true">&nbsp; </span>{{ $line }}</div>
                    @endif
                @endforeach
            </x-card>
        </section>
    @endif

    <form wire:submit="compare" class="space-y-4">
        <x-table aria-label="{{ __('Versions of this page') }}">
            <x-slot:head>
                <th scope="col">{{ __('Version') }}</th>
                <th scope="col">{{ __('From') }}</th>
                <th scope="col">{{ __('To') }}</th>
                <th scope="col">{{ __('Written by') }}</th>
                <th scope="col">{{ __('Date') }}</th>
                <th scope="col">{{ __('Actions') }}</th>
            </x-slot:head>
            @foreach ($versions as $row)
                <tr wire:key="version-{{ $row->number }}">
                    <th scope="row">
                        {{ $row->number }}
                        @if ($row->number === $page->current->number)
                            <x-badge tone="info">{{ __('Current') }}</x-badge>
                        @endif
                    </th>
                    <td><input type="radio" wire:model="from" value="{{ $row->number }}" class="size-5" aria-label="{{ __('Compare from version :number', ['number' => $row->number]) }}"></td>
                    <td><input type="radio" wire:model="to" value="{{ $row->number }}" class="size-5" aria-label="{{ __('Compare to version :number', ['number' => $row->number]) }}"></td>
                    <td>{{ $row->user->name }}</td>
                    <td><x-datetime :value="$row->created_at" /></td>
                    <td>
                        <div class="flex flex-wrap gap-1">
                            <flux:button size="sm" variant="ghost" wire:click="openVersion({{ $row->number }})" :aria-label="__('Show version :number', ['number' => $row->number])">{{ __('Show') }}</flux:button>
                            @if ($canWrite && $row->number !== $page->current->number)
                                <flux:button size="sm" variant="ghost" wire:click="restoreVersion({{ $row->number }})" wire:confirm="{{ __('Make version :number the current text again? The newer versions stay in the history.', ['number' => $row->number]) }}" :aria-label="__('Restore version :number', ['number' => $row->number])">{{ __('Restore') }}</flux:button>
                            @endif
                            @if ($canModerate)
                                <flux:button size="sm" variant="ghost" wire:click="removeVersion({{ $row->number }})" wire:confirm="{{ __('Delete version :number for good? You cannot bring it back.', ['number' => $row->number]) }}" :aria-label="__('Delete version :number', ['number' => $row->number])">{{ __('Delete') }}</flux:button>
                            @endif
                        </div>
                    </td>
                </tr>
            @endforeach
        </x-table>

        @if ($versions->hasPages())
            <flux:pagination :paginator="$versions" />
        @endif

        @if ($versions->total() > 1)
            @if ($errors->hasAny(['from', 'to']))
                <p role="alert" class="text-sm font-medium text-danger">{{ $errors->first('from') ?: $errors->first('to') }}</p>
            @endif
            <flux:button type="submit">{{ __('Compare selected') }}</flux:button>
        @endif
    </form>
</div>
