{{-- One gap inside a text. gap: ['id', 'kind', 'options']. --}}
@php $name = __('Gap :number', ['number' => $gap['id']]); @endphp
@switch($gap['kind'])
@case('select')
<select wire:key="{{ $model }}" wire:model.live="{{ $model }}" class="{{ $menu }} inline-block max-w-full" @disabled($locked) aria-label="{{ $name }}"><option value="">{{ __('Choose...') }}</option>@foreach ($gap['options'] as $option)<option value="{{ $option['id'] }}">{{ $option['text'] }}</option>@endforeach</select>
@break
@case('radio')
@case('checks')
<span wire:key="{{ $model }}" role="group" aria-label="{{ $name }}" @class(['my-1 inline-flex gap-x-4 gap-y-1', 'flex-col' => ! ($gap['inline'] ?? false), 'flex-wrap' => $gap['inline'] ?? false])>@foreach ($gap['options'] as $option)<label class="inline-flex items-center gap-2 leading-normal"><input type="{{ $gap['kind'] === 'radio' ? 'radio' : 'checkbox' }}" value="{{ $option['id'] }}" wire:model.live="{{ $model }}" @disabled($locked)> {{ $option['text'] }}</label>@endforeach</span>
@break
@default
<input type="text" wire:key="{{ $model }}" wire:model.live.debounce.500ms="{{ $model }}" class="{{ $menu }} inline-block w-36 max-w-full leading-normal" autocomplete="off" @if ($gap['kind'] === 'number') inputmode="decimal" @endif @readonly($locked) aria-label="{{ $name }}">
@endswitch
