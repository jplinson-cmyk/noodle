{{-- The Add menu under a page. addPage: null at the end of the quiz. --}}
@php
    $headingPage = $addPage ?? $lastPage;
    // A heading starts a page, so a page that already starts a section cannot get another one.
    $canHead = $mine->isNotEmpty() && $mine->first()->page !== $headingPage;
@endphp
<div class="mt-2 flex justify-end">
    <flux:dropdown position="bottom" align="end">
        <flux:button size="sm" icon="plus" :aria-label="$addPage === null ? __('Add at the end') : __('Add to page :page', ['page' => $addPage])">{{ __('Add') }}</flux:button>
        <flux:menu>
            <flux:menu.item icon="plus" x-on:click="$dispatch('choose-type', { url: {{ Js::from($createUrl($addPage)) }} })">{{ __('a new question') }}</flux:menu.item>
            <flux:menu.item icon="folder" wire:click="openDialog('bank', {{ $addPage ?? 'null' }})">{{ __('from question bank') }}</flux:menu.item>
            <flux:menu.item icon="arrow-path-rounded-square" wire:click="openDialog('random', {{ $addPage ?? 'null' }})">{{ __('a random question') }}</flux:menu.item>
            @if ($canHead)
                <flux:menu.item icon="h1" wire:click="addHeading({{ $headingPage }})">{{ __('a new section heading above page :page', ['page' => $headingPage]) }}</flux:menu.item>
            @else
                <flux:menu.item icon="h1" x-on:click="setTimeout(() => document.getElementById('section-{{ $section->id }}').focus(), 100)">{{ __('a new section heading') }}</flux:menu.item>
            @endif
        </flux:menu>
    </flux:dropdown>
</div>
