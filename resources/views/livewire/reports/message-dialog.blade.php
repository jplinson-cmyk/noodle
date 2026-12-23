{{-- "Send a message" to the people ticked in a list. The component has $selected, $message and sendMessage(). --}}
<flux:modal name="selected-message" class="w-full max-w-lg">
    <form wire:submit="sendMessage" class="space-y-6">
        <flux:heading size="lg">{{ trans_choice('{1}Send a message to 1 person|[0,*]Send a message to :count people', count($selected)) }}</flux:heading>
        <flux:textarea wire:model="message" rows="6" :label="__('Message')" :description="__('Plain text. They see it in Noodle, and get an email if they allow that.')" maxlength="4000" required />
        <div class="flex justify-end gap-2">
            <flux:modal.close>
                <flux:button>{{ __('Cancel') }}</flux:button>
            </flux:modal.close>
            <flux:button type="submit" variant="primary">{{ __('Send') }}</flux:button>
        </div>
    </form>
</flux:modal>
