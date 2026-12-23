{{-- Inside the registration form, above its button: extra questions this site asks here, and the policies to read first. --}}
@foreach (\App\Accounts\CustomFields::signup() as $field)
    @php
        $input = "custom[{$field->shortname}]";
        $answer = old("custom.{$field->shortname}", $field->default_value);
    @endphp
    <flux:field>
        @if ($field->type === 'checkbox')
            <flux:checkbox :name="$input" value="1" :label="$field->name" :checked="$errors->any() ? (bool) old('custom.'.$field->shortname) : (bool) $field->default_value" />
        @else
            <flux:label>{{ $field->name }}</flux:label>
            @if ($field->type === 'textarea')
                <flux:textarea :name="$input" rows="4" maxlength="5000" :required="$field->required">{{ $answer }}</flux:textarea>
            @elseif ($field->type === 'menu')
                <flux:select :name="$input" :required="$field->required">
                    <option value="">{{ __('Choose') }}</option>
                    @foreach ($field->options ?? [] as $option)
                        <option value="{{ $option }}" @selected($option === $answer)>{{ $option }}</option>
                    @endforeach
                </flux:select>
            @else
                <flux:input :name="$input" :type="$field->type === 'date' ? 'date' : 'text'" :value="$answer" maxlength="255" :required="$field->required" />
            @endif
        @endif
        <flux:error :name="'custom.'.$field->shortname" />
    </flux:field>
@endforeach

@php $policies = \App\Accounts\SitePolicies::readable(null) @endphp
@if ($policies->isNotEmpty())
    <div class="text-sm text-muted">
        <p>{{ __('Read these before you make an account:') }}</p>
        <ul class="mt-1 flex flex-col gap-1">
            @foreach ($policies as $policy)
                <li><a href="{{ route('policies.show', $policy) }}" target="_blank" class="text-accent-content underline">{{ $policy->title }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a></li>
            @endforeach
        </ul>
    </div>
@endif
