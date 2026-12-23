<x-form-section :title="__('Grading settings')" open>
    <div class="space-y-6">
        <flux:select wire:model="settings.strategy" :label="__('Grading strategy')" :description="__('Decides what the assessment form looks like. It cannot change once someone has assessed.')">
            @foreach (App\Enums\WorkshopStrategy::cases() as $strategy)
                <flux:select.option :value="$strategy->value">{{ $strategy->label() }}</flux:select.option>
            @endforeach
        </flux:select>
        <flux:input type="number" min="0.01" step="0.01" wire:model="settings.submission_points" :label="__('Grade for submission')" />
        <flux:input type="number" min="0" step="0.01" wire:model="settings.pass_points" :label="__('Submission grade to pass')" :description="__('Optional.')" />
        <flux:input type="number" min="0" step="0.01" wire:model="settings.assessment_points" :label="__('Grade for assessment')" :description="__('For how well a student assesses others. 0 means no grade for this.')" />
    </div>
</x-form-section>

<x-form-section :title="__('Submission settings')">
    <div class="space-y-6">
        <x-markdown-editor wire:model="settings.submission_instructions" :label="__('Instructions for submission')" />
        <flux:select wire:model="settings.text_mode" :label="__('Text')">
            <flux:select.option value="off">{{ __('Not allowed') }}</flux:select.option>
            <flux:select.option value="optional">{{ __('Allowed') }}</flux:select.option>
            <flux:select.option value="required">{{ __('Required') }}</flux:select.option>
        </flux:select>
        <flux:select wire:model="settings.files_mode" :label="__('File attachments')">
            <flux:select.option value="off">{{ __('Not allowed') }}</flux:select.option>
            <flux:select.option value="optional">{{ __('Allowed') }}</flux:select.option>
            <flux:select.option value="required">{{ __('Required') }}</flux:select.option>
        </flux:select>
        <flux:input type="number" min="1" max="7" wire:model="settings.max_files" :label="__('Maximum number of files')" />
        <x-datetime-input wire:model="settings.submit_from" :label="__('Open for submissions from')" />
        <flux:checkbox wire:model="settings.late_submissions" :label="__('Accept late submissions')" :description="__('People who have not handed in anything can still do so after the deadline and during the assessment phase.')" />
        <flux:checkbox wire:model="settings.auto_switch" :label="__('Start the assessment phase after the deadline')" :description="__('The due date is the submission deadline, so set one under Dates.')" />
    </div>
</x-form-section>

<x-form-section :title="__('Assessment settings')">
    <div class="space-y-6">
        <x-markdown-editor wire:model="settings.assessment_instructions" :label="__('Instructions for assessment')" />
        <flux:checkbox wire:model="settings.self_assessment" :label="__('Allow self-assessment')" :description="__('Students can also be asked to assess their own work.')" />
        <x-datetime-input wire:model="settings.assess_from" :label="__('Open for assessment from')" />
        <x-datetime-input wire:model="settings.assess_until" :label="__('Deadline for assessment')" />
    </div>
</x-form-section>

<x-form-section :title="__('Workshop feedback')">
    <div class="space-y-6">
        <flux:select wire:model="settings.feedback_mode" :label="__('Overall feedback')" :description="__('A comment at the end of the assessment form.')">
            <flux:select.option value="off">{{ __('Off') }}</flux:select.option>
            <flux:select.option value="optional">{{ __('Optional') }}</flux:select.option>
            <flux:select.option value="required">{{ __('Required') }}</flux:select.option>
        </flux:select>
        <x-markdown-editor wire:model="settings.conclusion" :label="__('Conclusion')" :description="__('Shown to students when the workshop is closed.')" rows="5" />
    </div>
</x-form-section>

<x-form-section :title="__('Example submissions')">
    <flux:select wire:model="settings.examples_mode" :label="__('Use examples')" :description="__('Students practise on examples you add and compare their assessment with yours.')">
        <flux:select.option value="off">{{ __('Not used') }}</flux:select.option>
        <flux:select.option value="voluntary">{{ __('Assessing the examples is voluntary') }}</flux:select.option>
        <flux:select.option value="before_submission">{{ __('Must be assessed before handing in own work') }}</flux:select.option>
        <flux:select.option value="before_assessment">{{ __('Must be assessed before assessing others') }}</flux:select.option>
    </flux:select>
</x-form-section>
