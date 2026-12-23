<?php

namespace App\Livewire\Admin\People;

use App\Accounts\SitePolicies;
use App\Models\SitePolicy;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

class PolicyForm extends Component
{
    /** Null for a new policy. */
    #[Locked]
    public ?int $policyId = null;

    public string $title = '';

    public string $type = 'site';

    public string $audience = 'signed_in';

    public string $summary = '';

    public string $body = '';

    public bool $optional = false;

    public string $status = 'draft';

    /** A spelling fix keeps the version, so nobody is asked again. */
    public bool $minor = false;

    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function mount(?int $policy = null): void
    {
        if ($policy !== null) {
            $found = SitePolicy::findOrFail($policy);
            $this->policyId = $found->id;
            $this->fill($found->only(['title', 'type', 'audience', 'body', 'optional', 'status']));
            $this->summary = (string) $found->summary;
        }
    }

    public function save(): void
    {
        $input = $this->validate([
            'title' => ['required', 'string', 'max:150'],
            'type' => ['required', Rule::in(array_keys(SitePolicy::TYPES))],
            'audience' => ['required', Rule::in(array_keys(SitePolicy::AUDIENCES))],
            'summary' => ['nullable', 'string', 'max:2000'],
            'body' => ['required', 'string', 'max:200000'],
            'optional' => ['boolean'],
            'status' => ['required', Rule::in(array_keys(SitePolicy::STATUSES))],
            'minor' => ['boolean'],
        ], attributes: ['title' => __('name'), 'body' => __('full text')]);

        $policy = $this->policy() ?? new SitePolicy;
        $changed = $policy->exists && ($policy->body !== $input['body'] || (string) $policy->summary !== $input['summary']);
        $newVersion = $changed && ! $input['minor'] && $this->agreed($policy) > 0;

        unset($input['minor']);
        SitePolicies::save($policy, ['summary' => $input['summary'] ?: null] + $input, $newVersion);

        Flux::toast(variant: 'success', text: $newVersion ? __('Saved as a new version. Everyone is asked again.') : __('Policy saved.'));
        $this->redirectRoute('admin.policies', navigate: true);
    }

    public function render(): View
    {
        $policy = $this->policy();
        $name = $policy->title ?? __('New policy');

        return view('livewire.admin.people.policy-form', [
            'heading' => $name,
            'agreed' => $policy ? $this->agreed($policy) : 0,
        ])->title($name);
    }

    private function policy(): ?SitePolicy
    {
        return $this->policyId ? SitePolicy::findOrFail($this->policyId) : null;
    }

    /** How many people agreed to the current version. */
    private function agreed(SitePolicy $policy): int
    {
        return $policy->agreements()->where('version', $policy->version)->count();
    }
}
