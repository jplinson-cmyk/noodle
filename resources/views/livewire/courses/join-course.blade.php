<div class="space-y-6">
    <x-page-header :title="$course->title" :breadcrumbs="[['label' => __('Courses'), 'url' => route('courses.index')], ['label' => $course->title, 'url' => null]]" />

    @if ($course->summary)
        <x-card class="max-w-3xl"><x-markdown :text="$course->summary" /></x-card>
    @endif

    <h2 class="text-2xl font-bold">{{ __('Enrolment options') }}</h2>

    @if ($closedToMe)
        <x-card class="max-w-3xl">
            <p>{{ $closedToMe }} {{ __('Ask your teacher if this is not right.') }}</p>
        </x-card>
    @elseif ($course->self_enrolment)
        <x-card class="max-w-3xl space-y-4">
            <h3 class="text-xl font-bold">{{ $course->enrolmentMethods->firstWhere('type', 'self')?->name ?: __('Self enrolment (Student)') }}</h3>

            {{-- Closed without a reason: the course lost its key. The form then gives the usual message. --}}
            @if (in_array($closed, ['early', 'late', 'full'], true))
                <p class="text-muted">
                    @switch($closed)
                        @case('early') {{ __('You can join from :date.', ['date' => App\Support\LocalTime::display(Illuminate\Support\Facades\Date::parse($settings['opens_at'], 'UTC'), auth()->user())]) }} @break
                        @case('late') {{ __('The time to join this course has passed.') }} @break
                        @case('full') {{ __('This course is full.') }} @break
                    @endswitch
                </p>
            @else
                <form wire:submit="join" class="space-y-6">
                    @if ($settings['keyless'] && ! $settings['group_keys'])
                        <p class="text-muted">{{ __('No enrolment key needed.') }}</p>
                        <flux:error name="key" />
                    @else
                        <flux:input type="password" viewable wire:model="key" :label="$settings['keyless'] ? __('Enrolment key (if you have one)') : __('Enrolment key')" :description="__('Your teacher gives you this.')" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="100" :required="! $settings['keyless']" />
                    @endif

                    <flux:button variant="primary" type="submit">{{ __('Enrol me') }}</flux:button>
                </form>
            @endif
        </x-card>
    @endif

    @if ($guests)
        <x-card class="max-w-3xl space-y-4">
            <h3 class="text-xl font-bold">{{ $course->enrolmentMethods->firstWhere('type', 'guest')?->name ?: __('Guest access') }}</h3>
            <p class="text-muted">{{ __('Guests read the course. They cannot hand in work, take quizzes or post.') }}</p>

            <form wire:submit="visit" class="space-y-6">
                @if ($guestPassword)
                    <flux:input type="password" viewable wire:model="password" :label="__('Password')" autocomplete="off" maxlength="100" required />
                @endif

                <flux:button type="submit">{{ __('Continue as a guest') }}</flux:button>
            </form>
        </x-card>
    @endif
</div>
