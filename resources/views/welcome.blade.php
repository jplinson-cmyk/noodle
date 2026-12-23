{{-- The public front page. An admin picks its parts under Site administration, Front page. --}}
@php
    use App\Courses\Categories;
    use App\Models\Course;
    use App\Settings\Settings;

    // The view engine passes this exception on as it is. guest() writes to the session, so it must only run here.
    if (auth()->guest() && Settings::get('force_login')) {
        throw new \Illuminate\Http\Exceptions\HttpResponseException(redirect()->guest(route('login')));
    }

    $parts = (auth()->check() ? Settings::get('front_items_user') : null) ?: Settings::get('front_items_guest');
    $supportEmail = Settings::get('support_email');

    // The same courses a stranger to them sees in the catalogue: published, and open to join.
    $open = fn ($courses) => $courses->where('is_published', true)->where('self_enrolment', true);
    $courses = in_array('courses', $parts, true)
        ? $open(Course::query())->with('category')->orderBy('title')->orderBy('id')->paginate(Settings::get('front_courses_per_page'))
        : null;
    $categories = in_array('categories', $parts, true)
        ? Categories::tree($open)->where('hidden', false)->where('depth', '<', Settings::get('front_category_depth'))
        : collect();
@endphp
<x-layouts::app>
    <x-page-header :title="Settings::get('site_name')">
        <x-slot:actions>
            @auth
                <flux:button variant="primary" :href="route('dashboard')" wire:navigate>{{ __('Go to dashboard') }}</flux:button>
            @elseif (Settings::get('registration_open'))
                <flux:button :href="route('register')" wire:navigate>{{ __('Create an account') }}</flux:button>
            @endauth
        </x-slot:actions>
    </x-page-header>

    <div class="space-y-8">
        @foreach ($parts as $part)
            @switch ($part)
                @case ('summary')
                    <x-card>
                        @if (filled(Settings::get('front_summary')))
                            <x-markdown :text="Settings::get('front_summary')" />
                        @else
                            <p>{{ auth()->check() ? __('Your courses, work and marks in one place.') : __('Your courses, work and marks in one place. Log in to open your courses.') }}</p>
                            @guest
                                @unless (Settings::get('registration_open'))
                                    <p class="mt-2 text-muted">{{ __('Need an account? Ask your teacher or administrator.') }}</p>
                                @endunless
                            @endguest
                        @endif
                    </x-card>
                    @break

                @case ('search')
                    <form role="search" action="{{ route('courses.index') }}" class="flex flex-wrap items-end gap-2">
                        <flux:input name="search" type="search" maxlength="100" :label="__('Search courses')" class="max-w-sm" />
                        <flux:button type="submit">{{ __('Search') }}</flux:button>
                    </form>
                    @break

                @case ('categories')
                    @if ($categories->isNotEmpty())
                        <section aria-labelledby="front-categories">
                            <h2 id="front-categories" class="mb-4 text-2xl/7 font-bold">{{ __('Course categories') }}</h2>
                            <ul class="divide-y divide-line rounded-md border border-line bg-surface">
                                @foreach ($categories as ['category' => $category, 'depth' => $depth])
                                    <li>
                                        <a href="{{ route('courses.index', ['category' => $category->id]) }}" class="flex justify-between gap-4 px-4 py-3 hover:bg-sunk-strong" @if ($depth) style="padding-inline-start: {{ 1 + $depth * 1.5 }}rem" @endif>
                                            <span class="min-w-0 wrap-anywhere text-accent-content">{{ $category->name }}</span>
                                            <span class="shrink-0 text-muted">{{ trans_choice(':count course|:count courses', $category->courses_count) }}</span>
                                        </a>
                                    </li>
                                @endforeach
                            </ul>
                        </section>
                    @endif
                    @break

                @case ('courses')
                    <section aria-labelledby="front-courses">
                        <h2 id="front-courses" class="mb-4 text-2xl/7 font-bold">{{ __('Available courses') }}</h2>
                        @if ($courses->isEmpty())
                            <x-empty-state icon="book-open" :title="__('No courses are open yet.')" />
                        @else
                            <ul class="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
                                @foreach ($courses as $course)
                                    <li class="relative flex flex-col overflow-hidden rounded-md border border-line bg-surface hover:border-accent-content">
                                        <span aria-hidden="true" class="h-28" style="background: repeating-linear-gradient(45deg, transparent 0 18px, rgb(255 255 255 / .12) 18px 36px) hsl({{ $course->id * 47 % 360 }} 40% 45%)"></span>
                                        <span class="flex flex-1 flex-col gap-1 p-4">
                                            <span class="text-sm text-muted">{{ $course->category?->name }}</span>
                                            <a href="{{ route('courses.show', $course) }}" class="font-bold wrap-anywhere text-accent-content after:absolute after:inset-0">{{ $course->title }}</a>
                                            @if ($course->summary)
                                                <span class="line-clamp-3 text-sm text-muted">{{ Str::limit(html_entity_decode(strip_tags((string) \App\Support\Markdown::render($course->summary))), 200) }}</span>
                                            @endif
                                        </span>
                                    </li>
                                @endforeach
                            </ul>
                            <div class="mt-4">{{ $courses->links() }}</div>
                        @endif
                    </section>
                    @break
            @endswitch
        @endforeach

        @if ($supportEmail)
            {{-- A phone has the same link in the footer below. --}}
            <p class="text-sm text-muted max-md:hidden">{{ __('Need help?') }} <a href="mailto:{{ $supportEmail }}" class="text-accent-content underline">{{ $supportEmail }}</a></p>
        @endif
    </div>
</x-layouts::app>
