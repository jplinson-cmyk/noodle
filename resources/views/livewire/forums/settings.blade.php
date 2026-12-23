@use('App\Forums\ForumKind')
@use('App\Forums\ForumType')
@use('App\Models\Scale')

<x-form-section :title="__('Forum')" open>
    <div class="space-y-6">
        <flux:select wire:model="settings.type" :label="__('Forum type')">
            @foreach (ForumKind::cases() as $kind)
                <flux:select.option :value="$kind->value">{{ $kind->label() }}</flux:select.option>
            @endforeach
        </flux:select>
        <flux:checkbox
            wire:model="settings.students_can_start"
            :label="__('Students can start discussions')"
            :description="__('Turn this off to let only staff start them. A standard forum for general use then becomes an announcements board: students do not reply there, and everyone in the course is told about each new announcement.')"
        />
    </div>
</x-form-section>

<x-form-section :title="__('Attachments and word count')">
    <div class="space-y-6">
        <flux:select wire:model="settings.max_attachment_kb" :label="__('Maximum attachment size')">
            @foreach (array_reverse(ForumType::ATTACHMENT_SIZES) as $size)
                <flux:select.option :value="$size">{{ ForumType::sizeLabel($size) }}</flux:select.option>
            @endforeach
        </flux:select>
        <flux:input wire:model="settings.max_attachments" type="number" min="0" max="100" class="sm:w-32"
            :label="__('Maximum number of attachments')" :description:trailing="__('0 means no files can be attached')" />
        <flux:checkbox wire:model="settings.show_word_count" :label="__('Display word count')" />
    </div>
</x-form-section>

<x-form-section :title="__('Subscription and tracking')">
    <div class="space-y-6">
        <flux:select wire:model="settings.subscription_mode" :label="__('Subscription mode')">
            <flux:select.option value="optional">{{ __('Optional subscription') }}</flux:select.option>
            <flux:select.option value="forced">{{ __('Forced subscription') }}</flux:select.option>
            <flux:select.option value="auto">{{ __('Auto subscription') }}</flux:select.option>
            <flux:select.option value="disabled">{{ __('Subscription disabled') }}</flux:select.option>
        </flux:select>
        <flux:select wire:model="settings.read_tracking" :label="__('Read tracking')">
            <flux:select.option value="optional">{{ __('Optional') }}</flux:select.option>
            <flux:select.option value="off">{{ __('Off') }}</flux:select.option>
        </flux:select>
    </div>
</x-form-section>

<x-form-section :title="__('Discussion locking')">
    <flux:select wire:model="settings.lock_after_days" :label="__('Lock discussions after a time with no posts')">
        <flux:select.option value="">{{ __('Do not lock discussions') }}</flux:select.option>
        @foreach (ForumType::LOCK_DAYS as $days)
            <flux:select.option :value="$days">{{ trans_choice(':count day|:count days', $days) }}</flux:select.option>
        @endforeach
    </flux:select>
</x-form-section>

<x-form-section :title="__('Post threshold for blocking')">
    <div class="space-y-6">
        <flux:select wire:model="settings.block_period_days" :label="__('Time period for blocking')">
            <flux:select.option value="0">{{ __('Do not block') }}</flux:select.option>
            @foreach (range(1, 7) as $days)
                <flux:select.option :value="$days">{{ trans_choice(':count day|:count days', $days) }}</flux:select.option>
            @endforeach
        </flux:select>
        <flux:input wire:model="settings.block_threshold" type="number" min="0" max="1000" class="sm:w-32"
            :label="__('Posts allowed in that time')" :description:trailing="__('0 means no limit. Staff are never blocked.')" />
        <flux:input wire:model="settings.warn_threshold" type="number" min="0" max="1000" class="sm:w-32"
            :label="__('Warn after this many posts')" :description:trailing="__('0 means no warning')" />
    </div>
</x-form-section>

<x-form-section :title="__('Whole forum grading')">
    <div class="space-y-6">
        <flux:select wire:model.live="settings.grade_type" :label="__('Grade type')" :description:trailing="__('One mark covers everything a student posts here.')">
            <flux:select.option value="none">{{ __('None') }}</flux:select.option>
            <flux:select.option value="value">{{ __('Points') }}</flux:select.option>
            <flux:select.option value="scale">{{ __('Scale') }}</flux:select.option>
        </flux:select>
        @if ($settings['grade_type'] === 'value')
            <flux:input wire:model="settings.grade_max" type="number" min="1" max="1000" class="sm:w-32" :label="__('Maximum grade')" />
            <flux:input wire:model="settings.pass_points" type="number" min="0" step="0.01" class="sm:w-32" :label="__('Grade to pass')" />
        @elseif ($settings['grade_type'] === 'scale')
            <flux:select wire:model="settings.scale_id" :label="__('Scale')">
                <flux:select.option value="">{{ __('Choose a scale') }}</flux:select.option>
                @foreach (Scale::for($course)->get(['id', 'name']) as $scale)
                    <flux:select.option :value="$scale->id">{{ $scale->name }}</flux:select.option>
                @endforeach
            </flux:select>
        @endif
    </div>
</x-form-section>

<x-form-section :title="__('Ratings')">
    <div class="space-y-6">
        <flux:select wire:model="settings.rating_roles" :label="__('Who can rate posts')">
            <flux:select.option value="none">{{ __('No ratings') }}</flux:select.option>
            <flux:select.option value="staff">{{ __('Teachers and assistants') }}</flux:select.option>
            <flux:select.option value="all">{{ __('Everyone in the course') }}</flux:select.option>
        </flux:select>
        <flux:select wire:model="settings.rating_aggregate" :label="__('Aggregate type')">
            <flux:select.option value="average">{{ __('Average of ratings') }}</flux:select.option>
            <flux:select.option value="count">{{ __('Count of ratings') }}</flux:select.option>
            <flux:select.option value="maximum">{{ __('Maximum rating') }}</flux:select.option>
            <flux:select.option value="minimum">{{ __('Minimum rating') }}</flux:select.option>
            <flux:select.option value="sum">{{ __('Sum of ratings') }}</flux:select.option>
        </flux:select>
        <flux:input wire:model="settings.rating_max" type="number" min="1" max="100" class="sm:w-32" :label="__('Maximum rating')" />
        <x-datetime-input wire:model="settings.rating_from" :label="__('Only rate posts made from')" />
        <x-datetime-input wire:model="settings.rating_to" :label="__('Only rate posts made until')" />
    </div>
</x-form-section>

<x-form-section :title="__('Posts needed to finish')">
    <div class="space-y-6">
        <flux:text>{{ __('Used when students finish this forum by posting. 0 means that kind of post is not asked for. With all three at 0, one post is enough.') }}</flux:text>
        <flux:input wire:model="settings.completion_posts" type="number" min="0" max="1000" class="sm:w-32" :label="__('Discussions or replies')" />
        <flux:input wire:model="settings.completion_discussions" type="number" min="0" max="1000" class="sm:w-32" :label="__('Discussions')" />
        <flux:input wire:model="settings.completion_replies" type="number" min="0" max="1000" class="sm:w-32" :label="__('Replies')" />
    </div>
</x-form-section>
