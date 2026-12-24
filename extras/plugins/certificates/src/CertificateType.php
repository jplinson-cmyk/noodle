<?php

namespace Addons\Certificates;

use Addons\Certificates\Models\Certificate;
use Addons\Certificates\Models\Issued;
use App\Activities\ActivityType;
use App\Enums\CompletionRule;
use App\Models\Activity;
use Illuminate\Support\Arr;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class CertificateType extends ActivityType
{
    public function key(): string
    {
        return 'certificates';
    }

    public function label(): string
    {
        return __('Certificate');
    }

    public function description(): string
    {
        return __('Students get a certificate with their name, to print or to save as a PDF.');
    }

    public function icon(): string
    {
        return 'trophy';
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted'];
    }

    public function completionLabel(string $rule): string
    {
        return $rule === 'submitted' ? __('Receive the certificate') : parent::completionLabel($rule);
    }

    public function defaults(): array
    {
        return [
            ...Certificate::words(), 'signer_name' => '', 'signer_role' => '',
            'design' => 'frame', 'orientation' => 'landscape', 'waits_for' => 'access', 'shows_grade' => false,
        ];
    }

    public function rules(): array
    {
        return [
            'title' => ['required', 'string', 'max:200'],
            'body' => ['required', 'string', 'max:600'],
            'signer_name' => ['nullable', 'string', 'max:100'],
            'signer_role' => ['nullable', 'string', 'max:100'],
            'design' => ['required', Rule::in(['frame', 'ribbon', 'band'])],
            'orientation' => ['required', Rule::in(['landscape', 'portrait'])],
            'waits_for' => ['required', Rule::in(['access', 'course'])],
            'shows_grade' => ['boolean'],
        ];
    }

    public function settingsView(): string
    {
        return 'certificates::settings';
    }

    public function load(Activity $a): array
    {
        return Arr::only(Certificate::of($a)->toArray(), array_keys($this->defaults()));
    }

    public function save(Activity $a, array $settings): void
    {
        if ($settings['waits_for'] === 'course' && $a->completion_rule !== CompletionRule::None) {
            throw ValidationException::withMessages(['completion_rule' => __('This certificate waits until the course is finished, so the course cannot wait for the certificate. Choose "None" here, or give the certificate as soon as students can open it.')]);
        }

        if (! $settings['shows_grade'] && str_contains($settings['body'], '{grade}')) {
            throw ValidationException::withMessages(['settings.body' => __('The text has {grade} in it. Tick "Print the course grade" below, or take the word out.')]);
        }

        Certificate::updateOrCreate(['activity_id' => $a->id], $settings);
    }

    public function component(): string
    {
        return 'certificates::view';
    }

    public function staffLinks(Activity $a): array
    {
        return [['label' => __('Certificates given'), 'url' => route('certificates.issued', $a)]];
    }

    public function submitters(Activity $a): array
    {
        return Issued::where('activity_id', $a->id)->whereNull('withdrawn_at')->pluck('user_id')->all();
    }
}
