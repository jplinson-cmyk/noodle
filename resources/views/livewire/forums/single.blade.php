{{-- A single simple discussion has no list: the forum page is the discussion. --}}
<div>
    @if ($discussion)
        <livewire:forums.discussion-thread :discussion="$discussion" :embedded="true" :key="'thread-'.$discussion->id" />
    @else
        <x-empty-state icon="chat-bubble-left-right" :title="__('This discussion was removed')">{{ __('Staff can save the settings of this forum to start it again.') }}</x-empty-state>
    @endif
</div>
