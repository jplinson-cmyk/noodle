<?php

namespace App\Feedback;

use App\Activities\ActivityType;
use App\Models\Activity;
use App\Models\FeedbackItem;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;

class FeedbackType extends ActivityType
{
    public function key(): string
    {
        return 'feedback';
    }

    public function label(): string
    {
        return __('Feedback');
    }

    public function description(): string
    {
        return __('A survey with your own questions, with or without names.');
    }

    public function icon(): string
    {
        return 'megaphone';
    }

    public function category(): string
    {
        return 'communication';
    }

    public function defaults(): array
    {
        return [
            'is_anonymous' => true,
            'allows_many' => false,
            'notifies_staff' => false,
            'numbers_questions' => true,
            'shows_analysis' => false,
            'completion_message' => '',
            'next_url' => '',
        ];
    }

    public function rules(): array
    {
        return [
            'is_anonymous' => ['required', 'boolean'],
            'allows_many' => ['required', 'boolean'],
            'notifies_staff' => ['required', 'boolean'],
            'numbers_questions' => ['required', 'boolean'],
            'shows_analysis' => ['required', 'boolean'],
            'completion_message' => ['nullable', 'string', 'max:10000'],
            'next_url' => ['nullable', 'url:http,https', 'max:2048'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.feedback.settings';
    }

    public function load(Activity $a): array
    {
        return array_map(fn (mixed $value) => $value ?? '', $a->feedback->only(array_keys($this->defaults())));
    }

    public function save(Activity $a, array $settings): void
    {
        $feedback = $a->feedback()->first();

        // People answered under one promise, so it stays that way.
        if ($feedback && $feedback->is_anonymous !== (bool) $settings['is_anonymous'] && $feedback->responses()->exists()) {
            throw ValidationException::withMessages(['settings.is_anonymous' => __('People have already answered, so this cannot be changed.')]);
        }

        $a->feedback()->updateOrCreate([], [
            ...$settings,
            'completion_message' => $settings['completion_message'] ?: null,
            'next_url' => $settings['next_url'] ?: null,
        ]);
    }

    public function component(): string
    {
        return 'feedback.feedback-home';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function staffLinks(Activity $a): array
    {
        return [
            ...Gate::allows('update', $a) ? [
                ['label' => __('Questions'), 'url' => route('feedback.questions', $a)],
                ['label' => __('Templates'), 'url' => route('feedback.templates', $a)],
            ] : [],
            ['label' => __('Analysis'), 'url' => route('feedback.analysis', $a)],
            ['label' => __('Responses'), 'url' => route('feedback.responses', $a)],
        ];
    }

    public function duplicate(Activity $from, Activity $to): void
    {
        parent::duplicate($from, $to);

        $from->feedback->items->each(fn (FeedbackItem $item) => $item->replicate()->fill(['activity_id' => $to->id])->save());
    }

    public function reset(Activity $a): void
    {
        Responses::clear($a);
    }

    public function submitters(Activity $a): array
    {
        return DB::table('feedback_respondents')->where('activity_id', $a->id)->pluck('user_id')->all();
    }
}
