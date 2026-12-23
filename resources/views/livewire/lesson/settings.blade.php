<x-form-section :title="__('Appearance')" open>
    <div class="space-y-6">
        <x-file-input :course="$course" wire:model="settings.media" :label="__('Linked media')" :description="__('A sound, film, picture or document that students can open on every page. Up to :size MB.', ['size' => App\Files\AllowedFile::limit($course)])" />
        @if ($media = $activity?->files()->where('collection', 'content')->first())
            <p class="text-sm text-muted wrap-anywhere">{{ __('Now: :name. A new file replaces it.', ['name' => $media->name]) }}</p>
            <flux:checkbox wire:model="settings.removes_media" :label="__('Remove this file')" />
        @endif
        <flux:checkbox wire:model="settings.shows_progress" :label="__('Show a progress bar')" />
        <flux:checkbox wire:model="settings.shows_score" :label="__('Show the score so far')" />
        <flux:checkbox wire:model="settings.shows_menu" :label="__('Show a menu of the content pages')" />
        <flux:input wire:model="settings.menu_min_percent" type="number" min="0" max="100" class="max-w-40" :label="__('Percent needed to see the menu')" :description="__('0 shows it to everyone. Otherwise a student sees it after an attempt with at least this score.')" />
        <flux:select wire:model="settings.next_activity_id" :label="__('Next activity')" :description="__('A button at the end of the lesson leads there.')" class="max-w-md">
            <option value="">{{ __('None') }}</option>
            @foreach (App\Lesson\LessonType::nextChoices($course, $activity?->id)->pluck('title', 'id') as $id => $title)
                <option value="{{ $id }}">{{ $title }}</option>
            @endforeach
        </flux:select>
    </div>
</x-form-section>

<x-form-section :title="__('Time and access')">
    <div class="space-y-6">
        <flux:input wire:model="settings.time_limit_minutes" type="number" min="1" max="10080" class="max-w-40" :label="__('Time limit in minutes')" :description="__('Leave blank for no limit. The clock starts when the student starts.')" />
        <flux:checkbox wire:model.live="settings.requires_password" :label="__('Ask for a password')" />
        @if ($settings['requires_password'] ?? false)
            <flux:input wire:model="settings.password" type="password" autocomplete="new-password" viewable class="max-w-md" :label="__('Password')" :description="__('Leave blank to keep the password that is set.')" />
        @endif
    </div>
</x-form-section>

<x-form-section :title="__('Going through the lesson')">
    <div class="space-y-6">
        <flux:checkbox wire:model="settings.allows_review" :label="__('Students can look back at their answers')" />
        <flux:checkbox wire:model="settings.offers_retry" :label="__('Offer to try a question again after a wrong answer')" :description="__('Only works with more than one try for each question.')" />
        <flux:select wire:model="settings.max_tries" :label="__('Tries for each question')" class="max-w-md">
            <option value="0">{{ __('No limit') }}</option>
            @foreach (range(1, 10) as $n)
                <option value="{{ $n }}">{{ $n }}</option>
            @endforeach
        </flux:select>
        <flux:checkbox wire:model="settings.default_feedback" :label="__('Say if an answer is right or wrong')" :description="__('For answers without feedback of their own.')" />
        <flux:select wire:model="settings.after_correct" :label="__('After a right answer')" class="max-w-md">
            <option value="normal">{{ __('Follow the jump of the answer') }}</option>
            <option value="unseen">{{ __('Show a question not seen yet') }}</option>
            <option value="unanswered">{{ __('Show a question not answered yet') }}</option>
        </flux:select>
        <flux:input wire:model="settings.pages_to_show" type="number" min="0" max="100" class="max-w-40" :label="__('Questions to show')" :description="__('Only for the last two choices above. 0 shows them all.')" />
    </div>
</x-form-section>

<x-form-section :title="__('Grade')">
    <div class="space-y-6">
        <flux:input wire:model="settings.max_points" inputmode="decimal" class="max-w-40" :label="__('Maximum grade')" />
        <flux:input wire:model="settings.pass_points" inputmode="decimal" class="max-w-40" :label="__('Grade to pass (optional)')" />
        <flux:checkbox wire:model="settings.is_practice" :label="__('Practice lesson')" :description="__('No grade goes to the gradebook.')" />
        <flux:checkbox wire:model="settings.custom_scoring" :label="__('Use the points of each answer')" :description="__('Off: every right answer counts 1.')" />
        <flux:checkbox wire:model="settings.allows_retakes" :label="__('Students can take the lesson again')" />
        <flux:select wire:model="settings.retake_grading" :label="__('Grade of several attempts')" class="max-w-md">
            <option value="mean">{{ __('Average of all attempts') }}</option>
            <option value="highest">{{ __('Highest attempt') }}</option>
        </flux:select>
        <flux:input wire:model="settings.min_questions" type="number" min="0" max="100" class="max-w-40" :label="__('Least number of questions')" :description="__('A student who answers fewer loses points for the missing ones.')" />
    </div>
</x-form-section>
