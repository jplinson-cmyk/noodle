<div>
    <x-page-header
        :title="$badge->name"
        :breadcrumbs="$award->user_id === auth()->id() ? [['label' => __('My badges'), 'url' => route('badges.mine')], ['label' => $badge->name, 'url' => null]] : []"
    />
    <div class="grid gap-6 md:grid-cols-[12rem_minmax(0,1fr)]">
        @include('livewire.profile.badge-image', ['badge' => $badge, 'class' => 'size-48'])
        <div class="flex flex-col gap-6">
            @if ($badge->status === 'inactive')
                <x-alert tone="info">{{ __('This badge is not given any more. It still counts for people who have it.') }}</x-alert>
            @endif
            <dl class="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_minmax(0,1fr)] [&_dt]:font-medium">
                <dt>{{ __('Given to') }}</dt>
                <dd>{{ $award->user->erased_at ? __('Deleted user') : $award->user->name }}</dd>
                <dt>{{ __('Given by') }}</dt>
                <dd>{{ $issuer }}</dd>
                <dt>{{ __('Date') }}</dt>
                <dd><x-datetime :value="$award->awarded_at" /></dd>
                <dt>{{ __('Description') }}</dt>
                <dd class="whitespace-pre-line wrap-anywhere">{{ $badge->description }}</dd>
                @if ($badge->tags)
                    <dt>{{ __('Tags') }}</dt>
                    <dd class="flex flex-wrap gap-1.5">@foreach ($badge->tags as $tag)<x-badge>{{ $tag }}</x-badge>@endforeach</dd>
                @endif
                @if ($criteria)
                    <dt>{{ __('How to earn it') }}</dt>
                    <dd><ul class="flex flex-col gap-1">@foreach ($criteria as $line)<li>{{ $line }}</li>@endforeach</ul></dd>
                @endif
            </dl>
        </div>
    </div>
</div>
