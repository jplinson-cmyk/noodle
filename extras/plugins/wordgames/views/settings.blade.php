@use('Addons\Wordgames\Kind')
@use('Addons\Wordgames\Words')

<x-form-section :title="__('Words')" open>
    <div class="space-y-6">
        <flux:textarea wire:model="settings.words" rows="10" :label="__('Words and clues')"
            :description="__('Write one word on each line, then an equals sign and its clue. For example: whale = The largest animal in the sea. A word can have up to :letters letters, and the list up to :words words.', ['letters' => Words::LONGEST, 'words' => Words::MAX])" />
        <livewire:wordgames::copy-words :$course wire:key="copy-words" />
    </div>
</x-form-section>

<x-form-section :title="__('Game')" open>
    <div class="space-y-6">
        <flux:radio.group wire:model="settings.game" :label="__('Kind of game')">
            @foreach (Kind::cases() as $kind)
                <flux:radio :value="$kind->value" :label="$kind->label()" :description="$kind->help()" />
            @endforeach
        </flux:radio.group>
        <flux:input wire:model="settings.words_per_round" type="number" min="3" max="20" class="max-w-40" :label="__('Words in a round')" :description="__('From 3 to 20, picked at random from the list. A crossword leaves out words that do not cross any other.')" />
        <flux:input wire:model="settings.max_rounds" type="number" min="0" max="1000" class="max-w-40" :label="__('Rounds for each student')" :description="__('0 is no limit.')" />
    </div>
</x-form-section>

<x-form-section :title="__('Grade')" open>
    <div class="space-y-6">
        <flux:checkbox wire:model="settings.is_practice" :label="__('Only practice')" :description="__('No grade goes to the gradebook. Otherwise the best round of each student counts, from 0 to 100.')" />
        <flux:input wire:model="settings.pass_points" inputmode="decimal" class="max-w-40" :label="__('Grade to pass (optional)')" />
    </div>
</x-form-section>
