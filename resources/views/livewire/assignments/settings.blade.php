{{-- The assignment part of the activity form. $course, $activity and $settings come from the form. --}}
@php
    $used = $activity && $activity->submissions()->exists();
    $extraFiles = $activity ? $activity->files()->where('collection', 'content')->orderBy('id')->get() : collect();
    $gradeType = $settings['grade_type'] ?? 'value';
@endphp

<x-form-section :title="__('Submission types')" open>
    <flux:checkbox wire:model.live="settings.accepts_text" :label="__('Online text')" />
    <flux:checkbox wire:model.live="settings.accepts_files" :label="__('File submissions')" />

    @if ($settings['accepts_text'] ?? false)
        <flux:input type="number" min="1" wire:model="settings.word_limit" :label="__('Word limit')" :placeholder="__('No limit')" />
    @endif

    @if ($settings['accepts_files'] ?? false)
        <flux:input type="number" min="1" max="20" wire:model="settings.max_files" :label="__('Maximum number of files')" />
        <flux:input type="number" min="1" wire:model="settings.max_file_mb" :label="__('Maximum size of a file (MB)')" :placeholder="__('Site limit: :size MB', ['size' => \App\Settings\Settings::get('max_upload_mb')])" />
        <flux:input wire:model="settings.file_types" :label="__('Accepted file types')" :placeholder="__('Any allowed type')" :description="__('Endings with commas between them, for example: pdf, docx')" />
    @endif

    @if (! ($settings['accepts_text'] ?? false) && ! ($settings['accepts_files'] ?? false))
        <x-alert>{{ __('With both off, students hand in nothing here. Use this for work done on paper or in class that you mark in Noodle.') }}</x-alert>
    @endif
</x-form-section>

<x-form-section :title="__('Additional files')">
    @foreach ($extraFiles as $file)
        <flux:checkbox wire:key="extra-{{ $file->id }}" wire:model="settings.remove_files" :value="$file->id" :label="__('Remove :name', ['name' => $file->name])" />
    @endforeach
    <x-file-input wire:model="settings.extra_files" multiple :label="__('Files for students')" :description="__('For example a template or a reading. Shown under the description.')" />
</x-form-section>

<x-form-section :title="__('Feedback types')">
    <flux:checkbox wire:model="settings.feedback_comments" :label="__('Feedback comments')" />
    <flux:checkbox wire:model="settings.feedback_files" :label="__('Feedback files')" />
    <flux:checkbox wire:model="settings.offline_worksheet" :label="__('Offline grading worksheet')" />
</x-form-section>

<x-form-section :title="__('Submission settings')">
    @foreach ([
        'require_submit' => __('Students must press "Submit assignment"'),
        'require_statement' => __('Students must accept the submission statement'),
    ] as $field => $label)
        <flux:select wire:key="yes-no-{{ $field }}" wire:model.boolean="settings.{{ $field }}" :label="$label">
            <flux:select.option value="false">{{ __('No') }}</flux:select.option>
            <flux:select.option value="true">{{ __('Yes') }}</flux:select.option>
        </flux:select>
    @endforeach
    <flux:input type="number" min="1" max="30" wire:model="settings.max_attempts" :label="__('Maximum attempts')" :placeholder="__('Unlimited')" />
    <flux:select wire:model="settings.reopen" :label="__('Another attempt starts')">
        <flux:select.option value="manual">{{ __('When staff allow it') }}</flux:select.option>
        <flux:select.option value="until_pass">{{ __('Automatically, until the student passes') }}</flux:select.option>
    </flux:select>
</x-form-section>

<x-form-section :title="__('Group submission settings')">
    <flux:select wire:model.boolean.live="settings.team_submission" :label="__('Students submit in groups')" :disabled="$used">
        <flux:select.option value="false">{{ __('No') }}</flux:select.option>
        <flux:select.option value="true">{{ __('Yes') }}</flux:select.option>
    </flux:select>
    @if ($settings['team_submission'] ?? false)
        @foreach ([
            'team_require_group' => __('Only students in a group may submit'),
            'team_all_submit' => __('Every member must submit'),
        ] as $field => $label)
            <flux:select wire:key="yes-no-{{ $field }}" wire:model.boolean="settings.{{ $field }}" :label="$label">
                <flux:select.option value="false">{{ __('No') }}</flux:select.option>
                <flux:select.option value="true">{{ __('Yes') }}</flux:select.option>
            </flux:select>
        @endforeach
    @endif
</x-form-section>

<x-form-section :title="__('Notifications')">
    @foreach ([
        'notify_graders' => __('Tell markers about every submission'),
        'notify_late' => __('Tell markers about late submissions'),
        'notify_students' => __('Tell students when their mark is ready'),
    ] as $field => $label)
        <flux:select wire:key="yes-no-{{ $field }}" wire:model.boolean="settings.{{ $field }}" :label="$label">
            <flux:select.option value="false">{{ __('No') }}</flux:select.option>
            <flux:select.option value="true">{{ __('Yes') }}</flux:select.option>
        </flux:select>
    @endforeach
    <x-datetime-input wire:model="settings.remind_at" :label="__('Remind me to grade by')" />
</x-form-section>

<x-form-section :title="__('Grade')">
    <flux:select wire:model.live="settings.grade_type" :label="__('Grade type')">
        <flux:select.option value="value">{{ __('Points') }}</flux:select.option>
        <flux:select.option value="scale">{{ __('Scale') }}</flux:select.option>
        <flux:select.option value="none">{{ __('None') }}</flux:select.option>
    </flux:select>

    @if ($gradeType === 'scale')
        <flux:select wire:model="settings.scale_id" :label="__('Scale')">
            <flux:select.option value="">{{ __('Choose a scale') }}</flux:select.option>
            @foreach (\App\Models\Scale::for($course)->get(['id', 'name']) as $scale)
                <flux:select.option :value="$scale->id">{{ $scale->name }}</flux:select.option>
            @endforeach
        </flux:select>
    @elseif ($gradeType === 'value')
        <flux:input type="number" min="0.01" step="0.01" wire:model="settings.max_points" :label="__('Maximum grade')" />
        <flux:input type="number" min="0" step="0.01" wire:model="settings.pass_points" :label="__('Grade to pass')" />
        <flux:select wire:model="settings.grading_method" :label="__('Grading method')" :description="__('For a rubric or a marking guide, save first. Then define it under Advanced grading.')">
            @foreach (\App\Assignments\AssignmentType::gradingMethods() as $value => $label)
                <flux:select.option :value="$value">{{ $label }}</flux:select.option>
            @endforeach
        </flux:select>
    @endif

    @if ($gradeType !== 'none')
        <flux:select wire:model="settings.category_id" :label="__('Grade category')">
            <flux:select.option value="">{{ __('No category') }}</flux:select.option>
            @foreach ($course->gradeCategories->whereNotNull('parent_id') as $category)
                <flux:select.option :value="$category->id">{{ $category->name }}</flux:select.option>
            @endforeach
        </flux:select>
    @endif

    @if ($used)
        <x-alert>{{ __('Work has been handed in, so anonymous submissions, the marking workflow and group submission can no longer change.') }}</x-alert>
    @endif

    @foreach ([
        'blind' => __('Anonymous submissions'),
        'hide_grader' => __('Hide the marker\'s name from students'),
        'workflow' => __('Use marking workflow'),
    ] as $field => $label)
        <flux:select wire:key="yes-no-{{ $field }}" wire:model.boolean.live="settings.{{ $field }}" :label="$label" :disabled="$used && $field !== 'hide_grader'">
            <flux:select.option value="false">{{ __('No') }}</flux:select.option>
            <flux:select.option value="true">{{ __('Yes') }}</flux:select.option>
        </flux:select>
    @endforeach
    @if ($settings['workflow'] ?? false)
        <flux:select wire:model.boolean="settings.allocation" :label="__('Use marking allocation')">
            <flux:select.option value="false">{{ __('No') }}</flux:select.option>
            <flux:select.option value="true">{{ __('Yes') }}</flux:select.option>
        </flux:select>
    @endif
</x-form-section>
