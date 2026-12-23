@php
    $tools = App\Models\LtiTool::usableIn($course)->orderBy('name')->get(['id', 'name', 'accepts_grades']);
    $chosen = $tools->firstWhere('id', (int) ($settings['lti_tool_id'] ?? 0));
@endphp

<x-form-section :title="__('Tool')" open>
    <div class="space-y-6">
        <flux:select wire:model.live="settings.lti_tool_id" :label="__('External tool')" :description="$tools->isEmpty() ? __('This course has no tools yet. Add one with the link below, then choose it here.') : null">
            <option value="">{{ __('Choose...') }}</option>
            @foreach ($tools as $tool)
                <option value="{{ $tool->id }}">{{ $tool->name }}</option>
            @endforeach
        </flux:select>
        <p class="text-sm text-muted">
            <a href="{{ route('courses.lti-tools', $course) }}" class="text-accent-content underline">{{ __('Add or change the tools of this course') }}</a>
        </p>
        <flux:input wire:model="settings.url" type="url" :label="__('Address inside the tool')" :description="__('Leave blank to open the start page of the tool.')" />
        <flux:select wire:model="settings.container" :label="__('Open the tool')" class="max-w-md">
            <option value="default">{{ __('As set for the tool') }}</option>
            @foreach (App\Lti\LtiType::containers() as $value => $name)
                <option value="{{ $value }}">{{ $name }}</option>
            @endforeach
        </flux:select>
        <flux:textarea wire:model="settings.custom_params" rows="3" :label="__('Custom values')" :description="__('One on each line, like chapter=3. The tool explains which ones it knows.')" />
    </div>
</x-form-section>

@if ($chosen?->accepts_grades)
    <x-form-section :title="__('Grade')">
        <div class="space-y-6">
            <flux:input wire:model="settings.max_points" inputmode="decimal" class="max-w-40" :label="__('Maximum grade')" />
            <flux:input wire:model="settings.pass_points" inputmode="decimal" class="max-w-40" :label="__('Grade to pass (optional)')" />
        </div>
    </x-form-section>
@endif
