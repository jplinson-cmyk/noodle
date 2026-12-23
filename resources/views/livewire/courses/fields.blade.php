{{-- The course settings, for a new course ($course is null) and an existing one. --}}
@php($course ??= null)

<x-form-section :title="__('General')" open>
    <flux:input wire:model="form.title" :label="__('Course full name')" maxlength="200" required />

    <flux:input wire:model="form.code" :label="__('Course short name')" :description="__('Shown in lists and above each page, such as BIO-101. Every course has its own.')" maxlength="50" required />

    @can('create', App\Models\Course::class)
        <flux:select wire:model="form.category_id" :label="__('Course category')" required>
            <option value="">{{ __('Choose a category') }}</option>
            @foreach ($categories as $id => $name)
                <option value="{{ $id }}">{{ $name }}</option>
            @endforeach
        </flux:select>
    @else
        <flux:input disabled :value="$categories[$course?->category_id] ?? $course?->category->name" :label="__('Course category')" :description="__('A site manager can move the course to another category.')" />
    @endcan

    <flux:select wire:model.boolean="form.is_published" :label="__('Course visibility')" :description="__('Hidden courses are seen only by their teachers and site managers.')">
        <option value="true">{{ __('Show') }}</option>
        <option value="false">{{ __('Hide') }}</option>
    </flux:select>

    <x-datetime-input wire:model="form.starts_at" :label="__('Course start date')" :description="__('Students can open the course from this moment.')" />
    <x-datetime-input wire:model="form.ends_at" :label="__('Course end date')" :description="__('Afterwards students can read it but not hand in work. Leave empty for no end.')" />
    <flux:input wire:model="form.id_number" :label="__('Course ID number')" :description="__('Only for matching with other systems.')" maxlength="100" />
</x-form-section>

<x-form-section :title="__('Description')">
    <x-markdown-editor wire:model="form.summary" :label="__('Course summary')" />

    @if ($course)
        <div class="space-y-3">
            @if ($currentCover)
                <div class="flex flex-wrap items-end gap-3">
                    <img src="{{ route('files.show', $currentCover) }}" alt="{{ __('Current course image') }}" class="aspect-video w-full max-w-xs rounded-md object-cover" />
                    <flux:button size="sm" wire:click="removeCover">{{ __('Remove image') }}</flux:button>
                </div>
            @endif
            <x-file-input wire:model="cover" :label="__('Course image')" :description="__('A JPG, PNG or WebP image. It is saved with the form.')" accept="image/jpeg,image/png,image/webp" />
        </div>
    @endif
</x-form-section>

<x-form-section :title="__('Course format')">
    <flux:select wire:model.live="form.format" :label="__('Format')" :description="__('Changing it never moves or deletes anything.')">
        @foreach (App\Livewire\Courses\CourseForm::FORMATS as $value => $label)
            <option value="{{ $value }}">{{ __($label) }}</option>
        @endforeach
    </flux:select>

    {{-- The keys make new fields instead of changing the old ones, which would lose the link to their label. --}}
    @if ($form->format === 'single')
        <div class="grid gap-4" wire:key="format-single">
        @if ($course)
            <flux:select wire:model="form.activity_id" :label="__('Activity')" :description="__('Opens instead of the course page. Teachers still see every section in edit mode.')" :required="$activities->isNotEmpty()">
                <option value="">{{ __('Choose...') }}</option>
                @foreach ($activities as $id => $title)
                    <option value="{{ $id }}">{{ Str::limit($title, 80) }}</option>
                @endforeach
            </flux:select>
        @else
            <p class="text-muted">{{ __('Add the activity after you create the course, then choose it here.') }}</p>
        @endif
        </div>
    @else
        <div class="grid gap-4" wire:key="format-sections">
        @unless ($course)
            <flux:input type="number" min="0" max="52" wire:model="form.sections" :label="__('Number of sections')" required />
        @endunless

        <flux:select wire:model="form.layout" :label="__('Course layout')">
            <option value="all">{{ __('Show all sections on one page') }}</option>
            <option value="one">{{ __('Show one section per page') }}</option>
        </flux:select>
        </div>
    @endif
</x-form-section>

<x-form-section :title="__('Appearance')">
    @foreach ([
        'show_grades' => __('Show gradebook to students'),
        'show_dates' => __('Show activity dates'),
        'show_completion_conditions' => __('Show activity completion conditions'),
    ] as $field => $label)
        <flux:select wire:model.boolean="form.{{ $field }}" :label="$label">
            <option value="true">{{ __('Yes') }}</option>
            <option value="false">{{ __('No') }}</option>
        </flux:select>
    @endforeach
</x-form-section>

<x-form-section :title="__('Files and uploads')">
    <flux:select wire:model="form.max_upload_mb" :label="__('Maximum upload size')">
        <option value="">{{ __('Site upload limit (:size MB)', ['size' => App\Settings\Settings::get('max_upload_mb')]) }}</option>
        @foreach (App\Livewire\Courses\CourseForm::uploadSizes() as $value => $label)
            <option value="{{ $value }}">{{ $label }}</option>
        @endforeach
    </flux:select>
</x-form-section>

<x-form-section :title="__('Completion tracking')">
    <flux:select wire:model.boolean="form.completion_enabled" :label="__('Enable completion tracking')">
        <option value="true">{{ __('Yes') }}</option>
        <option value="false">{{ __('No') }}</option>
    </flux:select>
</x-form-section>

<x-form-section :title="__('Groups')">
    <flux:select wire:model="form.group_mode" :label="__('Group mode')">
        @foreach (App\Groups\Groups::MODES as $value => $label)
            <option value="{{ $value }}">{{ __($label) }}</option>
        @endforeach
    </flux:select>

    <flux:select wire:model.boolean="form.group_mode_forced" :label="__('Force group mode')" :description="__('Every activity then uses the mode above.')">
        <option value="true">{{ __('Yes') }}</option>
        <option value="false">{{ __('No') }}</option>
    </flux:select>

    @if ($course)
        <flux:select wire:model="form.default_grouping_id" :label="__('Default grouping')">
            <option value="">{{ __('None') }}</option>
            @foreach ($groupings as $id => $name)
                <option value="{{ $id }}">{{ $name }}</option>
            @endforeach
        </flux:select>
    @endif
</x-form-section>
