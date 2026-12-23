<?php

namespace App\Activities;

use App\Enums\AttemptStatus;
use App\Enums\SubmissionStatus;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;
use App\Models\Post;
use App\Models\QuizAttempt;
use App\Models\Submission;

/** What a kind of activity supplies. The rest of the platform never checks for a type by name. */
abstract class ActivityType
{
    /** Stored in activities.type, so it never changes. */
    abstract public function key(): string;

    abstract public function label(): string;

    abstract public function description(): string;

    /** Flux icon name. */
    abstract public function icon(): string;

    /** @return array<string, mixed> the settings a new activity starts with */
    abstract public function defaults(): array;

    /** @return array<string, mixed> validation rules for settings.* */
    abstract public function rules(): array;

    /** Blade partial with inputs bound to settings.x */
    abstract public function settingsView(): string;

    /** @return array<string, mixed> the settings of an existing activity, for editing */
    abstract public function load(Activity $a): array;

    /**
     * Called inside a transaction, on create and on edit.
     *
     * @param  array<string, mixed>  $settings
     */
    abstract public function save(Activity $a, array $settings): void;

    /** Livewire component shown on the activity page. It receives :activity. */
    abstract public function component(): string;

    public function graded(): bool
    {
        return false;
    }

    /** @return list<string> */
    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed'];
    }

    /** @return list<string> the rules above, with "receive a grade" for every type that can be passed */
    final public function completionChoices(): array
    {
        $rules = $this->completionRules();

        return in_array('passed', $rules, true) ? [...array_values(array_diff($rules, ['passed'])), 'graded', 'passed'] : $rules;
    }

    /** What a student has to do under one of the rules above. Shown on the form, the course page and the activity. */
    public function completionLabel(string $rule): string
    {
        return match ($rule) {
            'manual' => __('Mark it as done'),
            'viewed' => __('View the activity'),
            'submitted' => $this->graded() ? __('Make a submission') : __('Post or answer at least once'),
            'graded' => __('Receive a grade'),
            'passed' => __('Receive a passing grade'),
            default => __('None'),
        };
    }

    /** @return array{opens_at: string, due_at: string, closes_at: string} the names of the dates on the form */
    public function dateLabels(): array
    {
        return ['opens_at' => __('Opens'), 'due_at' => __('Due'), 'closes_at' => __('Closes')];
    }

    /** True when settingsView() includes livewire.content.date-fields itself, so the form has no "Dates" section. */
    public function placesDates(): bool
    {
        return false;
    }

    /** @return list<array{label: string, url: string}> */
    public function staffLinks(Activity $a): array
    {
        return [];
    }

    /** Groups the activity chooser and colours the icon: assessment, collaboration, communication, interactive, resource or other. */
    public function category(): string
    {
        return 'other';
    }

    /** Whether a group mode changes what people see here. If not, the form and the course page do not offer one. */
    public function usesGroups(): bool
    {
        return $this->category() !== 'resource';
    }

    /** True when the content is printed on the course page itself, by inlineView(), which receives $activity. */
    public function showsInline(): bool
    {
        return false;
    }

    /** Blade partial for the course page. */
    public function inlineView(): ?string
    {
        return null;
    }

    /**
     * Copies the settings of one activity into a new one, inside a transaction. Never copies people's work.
     * Override it when there are child rows, or text that points at the copied files.
     */
    public function duplicate(Activity $from, Activity $to): void
    {
        $from->files()->where('collection', 'content')->get()->each(fn (File $file) => FileStore::copy($file, $to));

        $this->save($to, $this->load($from));
    }

    /** Deletes people's work, for "Reset course". */
    public function reset(Activity $a): void {}

    /**
     * Who has already handed in, finished or posted something, for the "submitted" completion rule.
     * Override it for work kept in other tables.
     *
     * @return list<int> user ids
     */
    public function submitters(Activity $a): array
    {
        return [
            ...Submission::where('activity_id', $a->id)->where('status', '!=', SubmissionStatus::Draft)->pluck('user_id'),
            ...QuizAttempt::where('activity_id', $a->id)->where('status', '!=', AttemptStatus::InProgress)->pluck('user_id'),
            ...Post::whereHas('discussion', fn ($discussion) => $discussion->where('activity_id', $a->id))->pluck('user_id'),
        ];
    }
}
