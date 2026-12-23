<x-layouts::auth :title="__('Policies')">
    <x-auth-header :title="__('Policies')" />
    @if ($policies->isEmpty())
        <p class="mt-4 text-muted">{{ __('This site has no policies yet.') }}</p>
    @else
        <ul class="mt-4 flex flex-col gap-4">
            @foreach ($policies as $policy)
                <li>
                    <a href="{{ route('policies.show', $policy) }}" class="font-bold text-accent-content hover:underline">{{ $policy->title }}</a>
                    @if ($policy->summary)
                        <x-markdown :text="$policy->summary" class="mt-1" />
                    @endif
                </li>
            @endforeach
        </ul>
    @endif
</x-layouts::auth>
