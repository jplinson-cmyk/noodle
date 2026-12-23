<div class="space-y-6">
    @error('restore')
        <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
    @enderror

    <section class="space-y-3">
        <h3 class="text-xl font-bold text-ink">{{ __('Pages') }}</h3>
        @if ($pages->isEmpty())
            <p class="text-muted">{{ __('This wiki has no pages yet.') }}</p>
        @else
            <x-table aria-label="{{ __('Pages') }}">
                <x-slot:head>
                    <th scope="col">{{ __('Page') }}</th>
                    <th scope="col">{{ __('Versions') }}</th>
                    <th scope="col">{{ __('Last changed') }}</th>
                    <th scope="col">{{ __('Actions') }}</th>
                </x-slot:head>
                @foreach ($pages as $item)
                    <tr wire:key="page-{{ $item->id }}">
                        <th scope="row" class="wrap-anywhere">@include('livewire.wiki.link', ['url' => \App\Wiki\WikiPages::url($activity, $space, $item->title), 'label' => $item->title, 'written' => true])</th>
                        <td>{{ $item->current->number }}</td>
                        <td>{{ $item->current->user->name }}, <x-datetime :value="$item->current->created_at" /></td>
                        <td><flux:button size="sm" variant="ghost" wire:click="removePage({{ $item->id }})" wire:confirm="{{ __('Remove this page? You can restore it here later.') }}" :aria-label="__('Remove :title', ['title' => $item->title])">{{ __('Remove') }}</flux:button></td>
                    </tr>
                @endforeach
            </x-table>
        @endif
    </section>

    @if ($removed->isNotEmpty())
        <section class="space-y-3">
            <h3 class="text-xl font-bold text-ink">{{ __('Removed pages') }}</h3>
            <x-table aria-label="{{ __('Removed pages') }}">
                <x-slot:head>
                    <th scope="col">{{ __('Page') }}</th>
                    <th scope="col">{{ __('Removed') }}</th>
                    <th scope="col">{{ __('Actions') }}</th>
                </x-slot:head>
                @foreach ($removed as $item)
                    <tr wire:key="removed-{{ $item->id }}">
                        <th scope="row" class="wrap-anywhere">{{ $item->title }}</th>
                        <td><x-datetime :value="$item->deleted_at" /></td>
                        <td><flux:button size="sm" variant="ghost" wire:click="restorePage({{ $item->id }})" :aria-label="__('Restore :title', ['title' => $item->title])">{{ __('Restore') }}</flux:button></td>
                    </tr>
                @endforeach
            </x-table>
        </section>
    @endif
</div>
