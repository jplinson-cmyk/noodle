<div>
    <x-empty-state icon="document-duplicate" :title="__('No wiki to show yet')">
        {{ $individual
            ? __('Every student gets a wiki of their own here. There are no students yet.')
            : __('Each group writes its own wiki here, and you are not in a group yet. Ask your teacher to add you to one.') }}
    </x-empty-state>
</div>
