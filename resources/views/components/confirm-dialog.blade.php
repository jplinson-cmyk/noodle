{{-- Asks the question of every wire:confirm. app.js fills in the words and opens it. Every layout needs one. --}}
<dialog id="confirm-dialog" role="alertdialog" aria-labelledby="confirm-question" class="m-auto w-[calc(100vw-1rem)] max-w-md rounded-[1rem] border border-line bg-surface p-6 text-ink shadow-lg backdrop:bg-black/50">
    <p id="confirm-question" class="wrap-anywhere whitespace-pre-line"></p>
    <div class="mt-6 flex flex-wrap justify-end gap-2">
        <flux:button onclick="this.closest('dialog').close()">{{ __('Cancel') }}</flux:button>
        <flux:button variant="primary" :square="false" data-confirm="act" />
        <flux:button variant="danger" :square="false" data-confirm="destroy" />
    </div>
</dialog>
