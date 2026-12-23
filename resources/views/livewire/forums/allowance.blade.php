@if ($allowance && ($allowance['blocked'] || $allowance['warn']))
    <x-alert tone="warning" class="mb-4">
        {{ $allowance['blocked']
            ? __('You have reached the limit of :limit posts for now. Try again later.', ['limit' => $allowance['limit']])
            : __('You have made :posted of the :limit posts allowed here for now.', ['posted' => $allowance['posted'], 'limit' => $allowance['limit']]) }}
    </x-alert>
@endif
