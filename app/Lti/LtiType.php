<?php

namespace App\Lti;

use App\Activities\ActivityType;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\LtiTool;
use App\Modules\Activities\GradeColumn;
use Illuminate\Support\Arr;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class LtiType extends ActivityType
{
    /** @return array<string, string> */
    public static function containers(): array
    {
        return ['embed' => __('Inside the page'), 'window' => __('In a new tab'), 'same' => __('In this tab')];
    }

    public function key(): string
    {
        return 'lti';
    }

    public function label(): string
    {
        return __('External tool');
    }

    public function description(): string
    {
        return __('Opens a learning tool from another site, without a second log in.');
    }

    public function icon(): string
    {
        return 'puzzle-piece';
    }

    public function category(): string
    {
        return 'other';
    }

    public function graded(): bool
    {
        return true;
    }

    public function usesGroups(): bool
    {
        return false;
    }

    public function defaults(): array
    {
        return ['lti_tool_id' => '', 'url' => '', 'custom_params' => '', 'container' => 'default', 'max_points' => '100', 'pass_points' => ''];
    }

    public function rules(): array
    {
        return [
            // save() says what to do when none is chosen.
            'lti_tool_id' => ['nullable', 'integer'],
            'url' => ['nullable', 'string', 'max:2048', 'url:http,https'],
            'custom_params' => ['nullable', 'string', 'max:5000'],
            'container' => ['required', Rule::in(['default', ...array_keys(self::containers())])],
            'max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:999999'],
            'pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'min:0', 'lte:settings.max_points'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.lti.settings';
    }

    public function load(Activity $a): array
    {
        $number = fn ($value) => $value === null ? '' : (string) (float) $value;
        $item = GradeColumn::find($a);

        return [
            ...array_map(fn ($value) => $value ?? '', $a->ltiActivity->only('lti_tool_id', 'url', 'custom_params', 'container')),
            'max_points' => $number($item->max_points ?? 100),
            'pass_points' => $number($item?->pass_points),
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $tool = LtiTool::usableIn($a->course)->find((int) ($settings['lti_tool_id'] ?? 0))
            ?? throw ValidationException::withMessages(['settings.lti_tool_id' => __('Choose one of the tools in the list.')]);

        if (filled($settings['url']) && ! Launch::staysWith($tool, $settings['url'])) {
            throw ValidationException::withMessages(['settings.url' => __('The address must be on the same site as the tool: :host.', ['host' => parse_url($tool->url, PHP_URL_HOST)])]);
        }

        $a->setRelation('ltiActivity', $a->ltiActivity()->updateOrCreate([], [
            'lti_tool_id' => $tool->id,
            'url' => $settings['url'] ?: null,
            'custom_params' => $settings['custom_params'] ?: null,
            'container' => $settings['container'],
        ]));

        if (! $tool->accepts_grades) {
            GradeColumn::close($a, __('This tool cannot send grades back. Choose another completion rule.'));

            return;
        }

        try {
            $item = GradeBook::updateItem(GradeColumn::open($a), ['max_points' => $settings['max_points'], 'pass_points' => filled($settings['pass_points']) ? $settings['pass_points'] : null]);
        } catch (ValidationException $e) {
            throw ValidationException::withMessages(Arr::prependKeysWith($e->errors(), 'settings.'));
        }

        GradeBook::recheckCompletion($item);
    }

    public function component(): string
    {
        return 'lti.tool-view';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'passed'];
    }

    public function submitters(Activity $a): array
    {
        return [];
    }

    /** Also into a course that cannot use the tool: the page there says so, and a teacher can pick another. */
    public function duplicate(Activity $from, Activity $to): void
    {
        $to->ltiActivity()->create($from->ltiActivity->only('lti_tool_id', 'url', 'custom_params', 'container'));

        if ($item = $from->gradeItem) {
            GradeBook::updateItem(GradeBook::itemFor($to), $item->only('max_points', 'pass_points'));
        }
    }
}
