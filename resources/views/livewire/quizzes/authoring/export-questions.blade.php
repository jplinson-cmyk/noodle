<div>
    <x-page-header :title="__('Export questions')" :breadcrumbs="[
        ['label' => __('My courses'), 'url' => route('my.courses')],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => __('Question bank'), 'url' => route('courses.questions', $course)],
        ['label' => __('Export'), 'url' => null],
    ]" />
    <x-course-nav :course="$course" />
    <x-tabs :label="__('Question bank')" :items="$tabs" />

    <div role="status" aria-live="polite">
        @if ($status)
            <p class="mb-4 rounded-md border border-line bg-sunk px-4 py-3">{{ $status }}</p>
        @endif
    </div>

    <form wire:submit="export">
        <x-form-section :title="__('File format')" open>
            <flux:radio.group wire:model="format" :label="__('File format')">
                <flux:radio value="xml" :label="__('Moodle XML')" :description="__('Keeps feedback, hints and tags. Calculated questions are left out.')" />
                <flux:radio value="gift" :label="__('GIFT')" :description="__('Plain text. Only the common types.')" />
                <flux:radio value="aiken" :label="__('Aiken')" :description="__('Plain text. Only multiple choice with one answer.')" />
            </flux:radio.group>
        </x-form-section>

        <x-form-section :title="__('General')" open>
            <div class="space-y-4">
                @include('livewire.quizzes.authoring.partials.category-fields', ['field' => 'category_id', 'label' => __('Export category')])
                <flux:checkbox wire:model="subcategories" :label="__('Include subcategories')" />
                <flux:checkbox wire:model="write_categories" :label="__('Write the categories to the file')" />
            </div>
        </x-form-section>

        <flux:button type="submit" variant="primary" class="mt-6">{{ __('Export questions to file') }}</flux:button>
    </form>
</div>
