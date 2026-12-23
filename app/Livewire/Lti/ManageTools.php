<?php

namespace App\Livewire\Lti;

use App\Audit\Audit;
use App\Lti\Keys;
use App\Lti\Launch;
use App\Lti\LtiType;
use App\Models\Activity;
use App\Models\Course;
use App\Models\LtiActivity;
use App\Models\LtiTool;
use Closure;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The tools of the whole site, for administrators, or those of one course, for its teachers. */
class ManageTools extends Component
{
    private const FIELDS = ['name', 'description', 'url', 'version', 'consumer_key', 'login_url', 'public_key', 'custom_params', 'container', 'shares_name', 'shares_email', 'accepts_grades', 'is_enabled'];

    #[Locked]
    public ?Course $course = null;

    #[Locked]
    public bool $editing = false;

    #[Locked]
    public ?int $toolId = null;

    public string $name = '';

    public ?string $description = '';

    public string $url = '';

    public string $version = '1.3';

    public ?string $consumer_key = '';

    /** Only what is typed now. The saved one never comes back to the browser. */
    public ?string $secret = '';

    public ?string $login_url = '';

    /** One address on each line. */
    public ?string $redirects = '';

    /** Only needed for grades. */
    public ?string $public_key = '';

    public ?string $custom_params = '';

    public string $container = 'embed';

    public bool $shares_name = false;

    public bool $shares_email = false;

    public bool $accepts_grades = false;

    public bool $is_enabled = true;

    public function booted(): void
    {
        $this->course ? Gate::authorize('update', $this->course) : Gate::authorize('manage-settings');
    }

    public function add(): void
    {
        $this->close();
        $this->editing = true;
    }

    public function edit(int $id): void
    {
        $tool = $this->tools()->findOrFail($id);
        $this->close();
        $this->editing = true;
        $this->toolId = $tool->id;
        $this->fill(array_map(fn ($value) => $value ?? '', $tool->only(self::FIELDS)));
        $this->redirects = implode("\n", $tool->redirect_urls ?? []);
    }

    public function close(): void
    {
        $this->resetExcept('course');
        $this->resetErrorBag();
    }

    public function save(): void
    {
        $tool = $this->toolId ? $this->tools()->findOrFail($this->toolId) : null;
        $old = $this->version === '1.1';
        // Inside our own frame, a page of this site could act for whoever looks at it.
        $isOurs = fn (string $url) => strcasecmp((string) parse_url($url, PHP_URL_HOST), (string) parse_url(Launch::issuer(), PHP_URL_HOST)) === 0;
        $address = ['string', 'max:2048', 'url:http,https', fn (string $field, string $value, Closure $fail) => $isOurs($value) && $fail(__('A tool cannot be a page of this site.'))];

        $valid = $this->validate([
            'name' => ['required', 'string', 'max:200'],
            'description' => ['nullable', 'string', 'max:1000'],
            'url' => ['required', ...$address],
            'version' => ['required', Rule::in(['1.1', '1.3'])],
            'consumer_key' => ['nullable', Rule::requiredIf($old), 'string', 'max:200'],
            'secret' => ['nullable', Rule::requiredIf($old && blank($tool?->secret)), 'string', 'max:500'],
            'login_url' => ['nullable', Rule::requiredIf(! $old), ...$address],
            'redirects' => ['nullable', Rule::requiredIf(! $old), 'string', 'max:10000', function (string $field, string $value, Closure $fail) use ($isOurs) {
                foreach ($this->lines($value) as $line) {
                    if (! Str::isUrl($line, ['http', 'https']) || $isOurs($line)) {
                        $fail(__('":line" is not the web address of a tool.', ['line' => Str::limit($line, 100)]));
                    }
                }
            }],
            'public_key' => ['nullable', Rule::requiredIf(! $old && $this->accepts_grades), 'string', 'max:5000',
                fn (string $field, string $value, Closure $fail) => $old || Keys::isPublicKey($value) || $fail(__('Paste an RSA public key of at least 2048 bits, with its first and last line.'))],
            'custom_params' => ['nullable', 'string', 'max:5000'],
            'container' => ['required', Rule::in(array_keys(LtiType::containers()))],
            'shares_name' => ['boolean'],
            'shares_email' => ['boolean'],
            'accepts_grades' => ['boolean', fn (string $field, bool $value, Closure $fail) => ! $value && $tool?->accepts_grades
                && Activity::whereRelation('ltiActivity', 'lti_tool_id', $tool->id)->whereIn('completion_rule', ['graded', 'passed'])->exists()
                && $fail(__('Activities with this tool are complete when a student passes. Change that first.'))],
            'is_enabled' => ['boolean'],
        ], attributes: ['url' => __('tool address'), 'login_url' => __('login address'), 'redirects' => __('redirect addresses'), 'consumer_key' => __('key'), 'public_key' => __('public key')]);

        $values = array_map(fn ($value) => $value === '' ? null : $value, array_intersect_key($valid, array_flip(self::FIELDS)));
        $values['redirect_urls'] = $old ? null : $this->lines((string) $valid['redirects']);

        if (filled($valid['secret'])) {
            $values['secret'] = $valid['secret'];
        }

        $saved = ($tool ?? new LtiTool(['course_id' => $this->course?->id, 'client_id' => Str::lower(Str::random(24))]))->fill($values);

        if (! $this->maySharePeople()) {
            // What an administrator allowed holds for the tool they looked at, so not for another address and not for a restored one.
            $same = $saved->getOriginal('is_enabled') && ! $saved->isDirty(['url', 'login_url', 'redirect_urls', 'version', 'consumer_key']);
            $saved->fill(['shares_name' => $same && $saved->getOriginal('shares_name'), 'shares_email' => $same && $saved->getOriginal('shares_email')]);
        }

        $saved->save();
        Audit::log($tool ? 'lti_tool.changed' : 'lti_tool.added', $saved, $this->course, ['name' => $saved->name, 'url' => $saved->url, 'shares_name' => $saved->shares_name, 'shares_email' => $saved->shares_email]);

        $this->close();
        Flux::toast(variant: 'success', text: __('Tool saved.'));
    }

    public function delete(int $id): void
    {
        $tool = $this->tools()->findOrFail($id);
        $tool->delete();
        Audit::log('lti_tool.deleted', $tool, $this->course, ['name' => $tool->name]);
        $this->close();
        Flux::toast(variant: 'success', text: __('Tool deleted.'));
    }

    public function render(): View
    {
        $tools = $this->tools()->orderBy('name')->get();

        return view('livewire.lti.manage-tools', [
            'tools' => $tools,
            'uses' => LtiActivity::whereIn('lti_tool_id', $tools->modelKeys())->whereHas('activity')->toBase()->groupBy('lti_tool_id')->selectRaw('lti_tool_id, count(*) as total')->pluck('total', 'lti_tool_id'),
            'shared' => $this->course ? LtiTool::whereNull('course_id')->where('is_enabled', true)->orderBy('name')->get() : collect(),
            'maySharePeople' => $this->maySharePeople(),
            'hasSecret' => $this->toolId && filled($this->tools()->find($this->toolId)?->secret),
            'platform' => [
                __('Platform ID') => Launch::issuer(),
                __('Deployment ID') => Launch::DEPLOYMENT,
                __('Public keyset address') => route('lti.keys'),
                __('Authentication request address') => route('lti.auth'),
                __('Access token address') => route('lti.token'),
            ],
        ])->title(__('External tools'))->layoutData($this->course ? ['course' => $this->course] : []);
    }

    /** A teacher alone cannot send the names and addresses of students to another site. */
    private function maySharePeople(): bool
    {
        return Gate::allows('manage-settings');
    }

    /** @return Builder<LtiTool> only the tools managed on this page */
    private function tools(): Builder
    {
        return LtiTool::where('course_id', $this->course?->id);
    }

    /** @return list<string> */
    private function lines(string $text): array
    {
        return array_values(array_filter(array_map(trim(...), preg_split('/\R/', $text)), fn (string $line) => $line !== ''));
    }
}
