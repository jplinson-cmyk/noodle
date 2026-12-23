<flux:select.option value="added">{{ __('Time added') }}</flux:select.option>
<flux:select.option value="changed">{{ __('Time changed') }}</flux:select.option>
<flux:select.option value="author">{{ __('Name of the author') }}</flux:select.option>
@foreach ($fields->whereNotIn('type', App\Records\Fields::FILES) as $field)
    <flux:select.option :value="(string) $field->id">{{ $field->name }}</flux:select.option>
@endforeach
