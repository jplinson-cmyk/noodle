<div>
    <x-page-header :title="__('Import questions')" :breadcrumbs="[
        ['label' => __('My courses'), 'url' => route('my.courses')],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => __('Question bank'), 'url' => route('courses.questions', $course)],
        ['label' => __('Import'), 'url' => null],
    ]" />
    <x-course-nav :course="$course" />
    <x-tabs :label="__('Question bank')" :items="$tabs" />

    @if ($result)
        <div id="import-result" tabindex="-1" class="space-y-4">
            @if ($result['problems'])
                <x-alert tone="{{ $result['names'] ? 'warning' : 'danger' }}" role="alert">
                    <p class="font-semibold">{{ $result['names'] ? __('Some questions were left out:') : __('Nothing was imported:') }}</p>
                    <ul class="mt-2 list-disc ps-5">
                        @foreach (array_slice($result['problems'], 0, 50) as $problem)
                            <li>{{ $problem }}</li>
                        @endforeach
                    </ul>
                    @if (count($result['problems']) > 50)
                        <p class="mt-2">{{ __('And :count more.', ['count' => count($result['problems']) - 50]) }}</p>
                    @endif
                </x-alert>
            @endif

            @if ($result['names'])
                <x-alert tone="success">{{ trans_choice(':count question imported.|:count questions imported.', count($result['names'])) }}</x-alert>
                <ol class="list-decimal space-y-1 ps-6">
                    @foreach ($result['names'] as $name)
                        <li class="wrap-anywhere">{{ $name }}</li>
                    @endforeach
                </ol>
                <flux:button variant="primary" :href="route('courses.questions', ['course' => $course, 'category' => $category_id])" wire:navigate>{{ __('Continue') }}</flux:button>
            @endif
            <flux:button wire:click="again">{{ $result['names'] ? __('Import another file') : __('Try again') }}</flux:button>
        </div>
    @else
        <form wire:submit="import">
            <x-form-section :title="__('File format')" open>
                <flux:radio.group wire:model="format" :label="__('File format')">
                    <flux:radio value="aiken" :label="__('Aiken')" :description="__('Plain text with simple multiple choice questions.')" />
                    <flux:radio value="gift" :label="__('GIFT')" :description="__('Plain text with most types of question.')" />
                    <flux:radio value="xml" :label="__('Moodle XML')" :description="__('Questions exported from Moodle or Noodle, with feedback, hints and tags. Pictures are left out.')" />
                </flux:radio.group>
            </x-form-section>

            <x-form-section :title="__('General')" open>
                <div class="space-y-4">
                    @include('livewire.quizzes.authoring.partials.category-fields', ['field' => 'category_id', 'label' => __('Import into category')])
                    <flux:checkbox wire:model="file_categories" :label="__('Use the categories in the file, inside this one')" />
                    <flux:select wire:model="match_grades" :label="__('A grade that is not in the list')">
                        <option value="error">{{ __('is an error') }}</option>
                        <option value="nearest">{{ __('becomes the nearest one in the list') }}</option>
                    </flux:select>
                    <flux:select wire:model.boolean="stop_on_error" :label="__('When a question has an error')">
                        <option value="true">{{ __('import nothing') }}</option>
                        <option value="false">{{ __('leave it out and import the rest') }}</option>
                    </flux:select>
                </div>
            </x-form-section>

            <x-form-section :title="__('Import questions from file')" open>
                <x-file-input wire:model="file" :label="__('File')" accept=".txt,.gift,.xml" />
            </x-form-section>

            <flux:button type="submit" variant="primary" class="mt-6">{{ __('Import') }}</flux:button>
        </form>
    @endif
</div>
