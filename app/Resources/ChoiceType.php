<?php

namespace App\Resources;

use App\Activities\ActivityType;
use App\Models\Activity;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ChoiceType extends ActivityType
{
    private const SETTINGS = ['layout', 'allow_update', 'multiple', 'limit_answers', 'publish', 'show_names', 'show_unanswered', 'include_inactive'];

    private const EMPTY_ROW = ['id' => null, 'text' => '', 'max_answers' => 0];

    public function key(): string
    {
        return 'choice';
    }

    public function label(): string
    {
        return __('Choice');
    }

    public function description(): string
    {
        return __('One question with a list of answers to pick from, such as a vote or a sign-up.');
    }

    public function icon(): string
    {
        return 'hand-raised';
    }

    public function category(): string
    {
        return 'communication';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function completionLabel(string $rule): string
    {
        return $rule === 'submitted' ? __('Make a choice') : parent::completionLabel($rule);
    }

    public function defaults(): array
    {
        return [
            'options' => array_fill(0, 5, self::EMPTY_ROW),
            'layout' => 'vertical',
            'allow_update' => false,
            'multiple' => false,
            'limit_answers' => false,
            'publish' => 'never',
            'show_names' => 0,
            'show_unanswered' => false,
            'include_inactive' => false,
        ];
    }

    public function rules(): array
    {
        return [
            'options' => ['required', 'array', 'list', 'max:50'],
            'options.*.id' => ['nullable', 'integer'],
            'options.*.text' => ['nullable', 'string', 'max:500'],
            'options.*.max_answers' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'layout' => ['required', Rule::in(['vertical', 'horizontal'])],
            'publish' => ['required', Rule::in(['never', 'answered', 'closed', 'always'])],
            ...array_fill_keys(['allow_update', 'multiple', 'limit_answers', 'show_names', 'show_unanswered', 'include_inactive'], ['boolean']),
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.resources.settings.choice';
    }

    public function load(Activity $a): array
    {
        if (! $a->choice) {
            return $this->defaults();
        }

        return [
            'options' => $a->choice->options->map->only('id', 'text', 'max_answers')->push(self::EMPTY_ROW, self::EMPTY_ROW)->all(),
            ...$a->choice->only(self::SETTINGS),
            // A number, because a menu in the browser cannot match its options against true and false.
            'show_names' => (int) $a->choice->show_names,
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $rows = collect($settings['options'])->filter(fn (array $row) => filled($row['text'] ?? null))->values();

        if ($rows->isEmpty()) {
            throw ValidationException::withMessages(['settings.options' => __('Write at least one option.')]);
        }

        $choice = $a->choice()->updateOrCreate([], collect($settings)->only(self::SETTINGS)->all());
        $old = $choice->options()->withCount('answers')->get()->keyBy('id');

        foreach ($old->except($rows->pluck('id')->filter()->all()) as $removed) {
            if ($removed->answers_count) {
                throw ValidationException::withMessages(['settings.options' => trans_choice(
                    '{1} One person chose ":option", so it cannot be removed. Delete that response first.|[2,*] :count people chose ":option", so it cannot be removed. Delete those responses first.',
                    $removed->answers_count, ['option' => $removed->text],
                )]);
            }

            $removed->delete();
        }

        foreach ($rows as $position => $row) {
            // An id from another choice (a tampered form, or a copy) is not in $old, so it only adds an option here.
            ($old[$row['id'] ?? 0] ?? $choice->options()->make())->fill([
                'text' => trim($row['text']),
                'max_answers' => (int) ($row['max_answers'] ?? 0),
                'position' => $position,
            ])->save();
        }
    }

    public function reset(Activity $a): void
    {
        $a->choice?->answers()->delete();
    }

    public function submitters(Activity $a): array
    {
        return $a->choice?->answers()->distinct()->pluck('user_id')->all() ?? [];
    }

    public function staffLinks(Activity $a): array
    {
        return [['label' => __('Responses'), 'url' => route('choices.responses', $a)]];
    }

    public function component(): string
    {
        return 'resources.choice-view';
    }
}
