@php
    $when = fn ($at) => $at ? \App\Support\LocalTime::display($at, auth()->user()).' ('.$at->diffForHumans().')' : __('Not recorded');
@endphp
<div>
    @if ($gone)
        <x-page-header :title="$person->erased_at ? __('Deleted user') : $person->name" />
        <p class="text-muted">{{ __('This account is no longer active.') }}</p>
    @else
        <x-page-header :title="$person->name">
            <x-slot:icon><x-avatar :user="$person" size="100" /></x-slot:icon>
            @if ($course)
                {{ $role?->label() }}, <a href="{{ route('courses.show', $course) }}" wire:navigate class="text-accent-content hover:underline">{{ $course->title }}</a>
            @endif
            <x-slot:actions>
                @if ($messages)
                    <flux:button :href="$messages" icon="chat-bubble-left" wire:navigate>{{ __('Message') }}</flux:button>
                @endif
                @if ($self)
                    <flux:button :href="route('profile.edit')" icon="pencil-square" wire:navigate>{{ __('Edit profile') }}</flux:button>
                @elseif (auth()->user()->can('update', $person))
                    <flux:button :href="route('admin.users.edit', $person)" icon="pencil-square" wire:navigate>{{ __('Edit profile') }}</flux:button>
                @endif
            </x-slot:actions>
        </x-page-header>

        @if (filled($person->description))
            <x-markdown :text="$person->description" class="mb-6" />
        @endif

        <div class="grid items-start gap-4 lg:grid-cols-2">
            <div class="flex flex-col gap-4">
                <x-block :title="__('User details')">
                    <dl class="flex flex-col gap-3 [&_dt]:font-bold">
                        @if ($emailShown)
                            <div><dt>{{ __('Email address') }}</dt><dd class="wrap-anywhere"><a href="mailto:{{ $person->email }}" class="text-accent-content hover:underline">{{ $person->email }}</a></dd></div>
                        @endif
                        @if ($person->country)
                            <div><dt>{{ __('Country') }}</dt><dd>{{ \App\Settings\Countries::all()[$person->country] ?? $person->country }}</dd></div>
                        @endif
                        @if ($person->city)
                            <div><dt>{{ __('City or town') }}</dt><dd>{{ $person->city }}</dd></div>
                        @endif
                        @if ($self || auth()->user()->managesSite())
                            <div><dt>{{ __('Timezone') }}</dt><dd>{{ str_replace('_', ' ', $person->timezone ?? \App\Settings\Settings::get('timezone')) }}</dd></div>
                            @if ($person->phone)
                                <div><dt>{{ __('Phone') }}</dt><dd>{{ $person->phone }}</dd></div>
                            @endif
                        @endif
                        @if ($person->web_page)
                            <div><dt>{{ __('Web page') }}</dt><dd class="wrap-anywhere"><a href="{{ $person->web_page }}" rel="nofollow noopener noreferrer" target="_blank" class="text-accent-content hover:underline">{{ $person->web_page }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a></dd></div>
                        @endif
                        @if ($person->interests)
                            <div>
                                <dt>{{ __('Interests') }}</dt>
                                <dd class="mt-1 flex flex-wrap gap-1.5">@foreach ($person->interests as $interest)<x-badge>{{ $interest }}</x-badge>@endforeach</dd>
                            </div>
                        @endif
                        @foreach ($custom as $field)
                            <div><dt>{{ $field['label'] }}</dt><dd class="whitespace-pre-line wrap-anywhere">{{ $field['value'] }}</dd></div>
                        @endforeach
                    </dl>
                    @if (! $emailShown && ! $person->country && ! $person->city && ! $person->web_page && ! $person->interests && ! $custom && ! $self)
                        <p class="text-muted">{{ __('Nothing to show.') }}</p>
                    @endif
                </x-block>

                <x-block :title="__('Course details')">
                    <h3 class="font-bold">{{ __('Course profiles') }}</h3>
                    @if ($shared->isEmpty())
                        <p class="text-muted">{{ __('No courses.') }}</p>
                    @else
                        <ul class="mt-1 flex flex-col gap-1.5">
                            @foreach ($shared as $in)
                                <li class="wrap-anywhere">
                                    @if ($course?->is($in))
                                        <span aria-current="page">{{ $in->title }}</span>
                                    @else
                                        <a href="{{ route('user.show', ['user' => $person->id, 'course' => $in->id]) }}" wire:navigate class="text-accent-content hover:underline">{{ $in->title }}</a>
                                    @endif
                                </li>
                            @endforeach
                        </ul>
                        @if ($course)
                            <h3 class="mt-3 font-bold">{{ __('Roles') }}</h3>
                            <p>{{ $role?->label() }}</p>
                            <p class="mt-3"><a href="{{ route('user.show', $person->id) }}" wire:navigate class="text-accent-content hover:underline">{{ __('Full profile') }}</a></p>
                        @endif
                    @endif
                </x-block>
            </div>

            <div class="flex flex-col gap-4">
                @if ($awards->isNotEmpty() || $self)
                    <x-block :title="__('Badges')">
                        @if ($awards->isEmpty())
                            <p class="text-muted">{{ __('You have no badges yet') }}</p>
                        @else
                            <ul class="grid grid-cols-3 gap-3 sm:grid-cols-4">
                                @foreach ($awards as $award)
                                    <li><a href="{{ route('badges.show', $award->hash) }}" wire:navigate class="flex flex-col items-center gap-1 text-center text-sm text-accent-content hover:underline">
                                        @include('livewire.profile.badge-image', ['badge' => $award->badge, 'class' => 'size-16'])
                                        <span class="wrap-anywhere">{{ $award->badge->name }}</span>
                                    </a></li>
                                @endforeach
                            </ul>
                        @endif
                    </x-block>
                @endif

                <x-block :title="__('Miscellaneous')">
                    <ul class="flex flex-col gap-1.5 [&_a]:text-accent-content [&_a:hover]:underline">
                        <li><a href="{{ route('user.posts', array_filter(['user' => $person->id, 'course' => $course?->id])) }}" wire:navigate>{{ __('Forum posts') }}</a></li>
                        <li><a href="{{ route('user.posts', array_filter(['user' => $person->id, 'course' => $course?->id, 'starts' => 1])) }}" wire:navigate>{{ __('Forum discussions') }}</a></li>
                    </ul>
                </x-block>

                @if ($reports)
                    <x-block :title="__('Reports')">
                        <ul class="flex flex-col gap-1.5 [&_a]:text-accent-content [&_a:hover]:underline">
                            @foreach ($reports as $label => $url)
                                <li><a href="{{ $url }}" wire:navigate>{{ $label }}</a></li>
                            @endforeach
                        </ul>
                    </x-block>
                @endif

                @if ($self)
                    <x-block :title="__('Privacy and policies')">
                        <ul class="flex flex-col gap-1.5 [&_a]:text-accent-content [&_a:hover]:underline">
                            <li><a href="{{ route('account.data') }}" wire:navigate>{{ __('Your data') }}</a></li>
                            <li><a href="{{ route('policies.index') }}" wire:navigate>{{ __('Site policies') }}</a></li>
                        </ul>
                    </x-block>
                @endif

                @if ($self || $staff)
                    <x-block :title="__('Login activity')">
                        <dl class="flex flex-col gap-3 [&_dt]:font-bold">
                            <div><dt>{{ __('First access to site') }}</dt><dd>{{ $when($person->first_login_at) }}</dd></div>
                            <div><dt>{{ __('Last access to site') }}</dt><dd>{{ $when($person->last_access_at) }}</dd></div>
                        </dl>
                    </x-block>
                @endif
            </div>
        </div>
    @endif
</div>
