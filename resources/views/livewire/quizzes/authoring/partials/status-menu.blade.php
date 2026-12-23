<select class="{{ $menu }} text-sm" wire:change="changeStatus({{ $question->id }}, $event.target.value)" aria-label="{{ __('Status of :question', ['question' => $name]) }}">
    <option value="ready" @selected($question->status === 'ready')>{{ __('Ready') }}</option>
    <option value="draft" @selected($question->status === 'draft')>{{ __('Draft') }}</option>
</select>
