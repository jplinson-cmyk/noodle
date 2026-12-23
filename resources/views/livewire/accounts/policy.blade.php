<x-layouts::auth :title="$policy->title">
    <x-auth-header :title="$policy->title" />
    <p class="mt-1 text-sm text-muted">{{ __('Version :version', ['version' => $policy->version]) }}, <x-datetime :value="$policy->updated_at" /></p>
    <x-markdown :text="$policy->body" class="mt-4" />
    <p class="mt-6"><a href="{{ route('policies.index') }}" class="text-accent-content hover:underline">{{ __('All policies') }}</a></p>
</x-layouts::auth>
