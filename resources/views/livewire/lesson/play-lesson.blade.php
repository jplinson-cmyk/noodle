<div>
    @include('livewire.activities.header', ['heading' => $attempt?->is_preview ? __('Preview') : null])

    @if ($attempt)
        <div class="space-y-6" x-data x-on:lesson-page.window="$nextTick(() => { $refs.top?.focus(); $refs.top?.scrollIntoView({ block: 'nearest' }) })">
            @if ($secondsLeft !== null)
                <p wire:ignore wire:key="clock-{{ $attempt->id }}" role="timer" class="font-medium"
                    x-data="{ end: Date.now() + {{ $secondsLeft }} * 1000, left: {{ $secondsLeft }}, timer: null }"
                    x-init="timer = setInterval(() => { left = Math.max(0, Math.round((end - Date.now()) / 1000)); if (left === 0) { clearInterval(timer); $wire.timeUp() } }, 1000)"
                    x-on:livewire:navigating.window="clearInterval(timer)">
                    {{ __('Time left:') }} <span x-text="Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')"></span>
                </p>
            @endif

            <div class="flex flex-col gap-6 md:flex-row">
                @if ($menu->isNotEmpty())
                    <nav aria-label="{{ __('Lesson menu') }}" class="md:w-56 md:shrink-0">
                        <ul class="space-y-1">
                            @foreach ($menu as $entry)
                                <li wire:key="menu-{{ $entry->id }}">
                                    <button type="button" wire:click="open({{ $entry->id }})" @if ($entry->id === $page?->id) aria-current="page" @endif class="w-full rounded-sm px-3 py-2 text-start text-accent-content wrap-anywhere hover:underline aria-[current]:bg-accent-soft aria-[current]:font-bold">{{ $entry->title }}</button>
                                </li>
                            @endforeach
                        </ul>
                    </nav>
                @endif

                <div class="min-w-0 flex-1 space-y-6">
                    @if ($score && ! $attempt->finished_at)
                        <p class="text-sm text-muted">{{ __('You have earned :earned of :possible points so far.', ['earned' => $score['earned'], 'possible' => $score['possible']]) }}</p>
                    @endif

                    @if ($media)
                        {{-- Left alone by Livewire, so a sound plays on from page to page. --}}
                        <details wire:ignore wire:key="media-{{ $media->id }}">
                            <summary class="cursor-pointer text-accent-content wrap-anywhere">{{ __('Media: :name', ['name' => $media->name]) }}</summary>
                            <div class="mt-3">
                                @if ($media->kind() === 'other')
                                    <a href="{{ route('files.show', $media) }}" class="text-accent-content underline wrap-anywhere">{{ __('Download :name', ['name' => $media->name]) }}</a>
                                @else
                                    @include('livewire.resources.player', ['file' => $media, 'label' => $media->name])
                                @endif
                            </div>
                        </details>
                    @endif

                    @if ($result && $page)
                        <x-card class="space-y-4">
                            <h2 x-ref="top" tabindex="-1" class="text-2xl/7 font-bold wrap-anywhere">{{ $page->title }}</h2>
                            <x-markdown :text="$page->body" />
                            <div>
                                <p class="text-sm font-medium text-muted">{{ __('Your answer') }}</p>
                                @foreach ($result['texts'] as $text)
                                    <p class="whitespace-pre-line wrap-anywhere">{{ $text }}</p>
                                @endforeach
                            </div>
                            <div role="status">
                                @if ($lesson->default_feedback && $result['is_correct'] !== null)
                                    <x-alert :tone="$result['is_correct'] ? 'success' : 'danger'">{{ $result['is_correct'] ? __('That is right.') : __('That is not right.') }}</x-alert>
                                @endif
                                @if ($result['feedback'])
                                    <x-markdown :text="$result['feedback']" class="mt-3" />
                                @elseif ($page->type === 'essay')
                                    <p>{{ __('Your answer is saved. A teacher will read it.') }}</p>
                                @endif
                            </div>
                            <div class="flex flex-wrap gap-2">
                                @if ($result['retry'])
                                    <flux:button variant="primary" wire:click="tryAgain">{{ __('Try this question again') }}</flux:button>
                                    <flux:button wire:click="next">{{ __('Go on') }}</flux:button>
                                @else
                                    <flux:button variant="primary" wire:click="next">{{ __('Continue') }}</flux:button>
                                @endif
                            </div>
                        </x-card>
                    @elseif ($page)
                        <x-card class="space-y-6" wire:key="page-{{ $page->id }}">
                            <h2 id="page-title" x-ref="top" tabindex="-1" class="text-2xl/7 font-bold wrap-anywhere">{{ $page->title }}</h2>
                            @if ($page->type === 'content')
                                @include('livewire.glossary.text', ['text' => $page->body, 'course' => $activity->course])
                            @else
                                <x-markdown :text="$page->body" />
                            @endif

                            @if ($page->type === 'content')
                                <div class="flex flex-wrap gap-2">
                                    @foreach ($question['choices'] as $button)
                                        <flux:button :variant="$loop->first ? 'primary' : 'outline'" wire:key="button-{{ $button['id'] }}" wire:click="press({{ Js::from($button['id']) }})">{{ $button['text'] }}</flux:button>
                                    @endforeach
                                </div>
                            @elseif ($noTries)
                                <x-alert>{{ __('You have used every try for this question.') }}</x-alert>
                                <flux:button variant="primary" wire:click="skip">{{ __('Continue') }}</flux:button>
                            @else
                                <form wire:submit="answer" class="space-y-6">
                                    @if (in_array($page->type, ['true_false', 'choice'], true))
                                        <div role="{{ $question['several'] ? 'group' : 'radiogroup' }}" aria-labelledby="page-title" class="grid gap-3">
                                            @if ($question['several'])
                                                <p class="text-sm text-muted">{{ __('Choose every right answer.') }}</p>
                                            @endif
                                            @foreach ($question['choices'] as $choice)
                                                <label wire:key="choice-{{ $choice['id'] }}" class="flex items-start gap-2">
                                                    <input type="{{ $question['several'] ? 'checkbox' : 'radio' }}" name="response" value="{{ $choice['id'] }}" wire:model="response" class="mt-1 size-4 shrink-0 accent-(--color-accent)">
                                                    <span class="min-w-0 wrap-anywhere">{{ $choice['text'] }}</span>
                                                </label>
                                            @endforeach
                                        </div>
                                    @elseif ($page->type === 'matching')
                                        <div class="space-y-4">
                                            @foreach ($question['choices'] as $pair)
                                                <div wire:key="pair-{{ $pair['id'] }}" class="grid items-center gap-2 sm:grid-cols-2">
                                                    <label for="pair-{{ $pair['id'] }}" class="wrap-anywhere">{{ $pair['text'] }}</label>
                                                    <flux:select wire:model="response.{{ $pair['id'] }}" id="pair-{{ $pair['id'] }}">
                                                        <option value="">{{ __('Choose...') }}</option>
                                                        @foreach ($question['options'] as $index => $option)
                                                            <option value="{{ $index }}">{{ $option }}</option>
                                                        @endforeach
                                                    </flux:select>
                                                </div>
                                            @endforeach
                                        </div>
                                    @elseif ($page->type === 'essay')
                                        <flux:textarea wire:model="response" rows="10" maxlength="50000" :aria-label="__('Your answer')" />
                                    @else
                                        <flux:input wire:model="response" maxlength="500" autocomplete="off" :inputmode="$page->type === 'numeric' ? 'decimal' : null" :aria-label="__('Your answer')" class="max-w-md" />
                                    @endif
                                    <flux:error name="response" :deep="false" />
                                    <flux:button type="submit" variant="primary">{{ __('Submit') }}</flux:button>
                                </form>
                            @endif
                        </x-card>
                    @else
                        <x-card class="space-y-4">
                            <h2 x-ref="top" tabindex="-1" class="text-2xl/7 font-bold">{{ $attempt->expires_at && $attempt->finished_at->gte($attempt->expires_at) ? __('Your time is over') : __('You have reached the end of the lesson') }}</h2>
                            @if (! $score)
                                <p>{{ __('Your score is not released yet.') }}</p>
                            @elseif ($score['waiting'])
                                <p>{{ trans_choice('Your score comes when a teacher has read your essay.|Your score comes when a teacher has read your :count essays.', $score['waiting']) }}</p>
                            @elseif ($score['percent'] !== null)
                                <p>{{ __('You earned :earned of :possible points.', ['earned' => $score['earned'], 'possible' => $score['possible']]) }}</p>
                                <p class="text-xl/6 font-bold">{{ __('Score: :percent', ['percent' => App\Grades\GradeBook::percent($score['percent'])]) }}</p>
                            @endif
                            <div class="flex flex-wrap gap-2">
                                @if ($next)
                                    <flux:button variant="primary" :href="route('activities.show', $next)" wire:navigate>{{ __('Go on to :title', ['title' => $next->title]) }}</flux:button>
                                @endif
                                <flux:button :variant="$next ? 'outline' : 'primary'" :href="route('courses.show', $activity->course)" wire:navigate>{{ __('Back to the course') }}</flux:button>
                                @if ($lesson->allows_review && ! $attempt->is_preview)
                                    <flux:button :href="route('lesson.attempt', [$activity, $attempt->id])" wire:navigate>{{ __('Look back at your answers') }}</flux:button>
                                @endif
                                @if ($mayRetake || $attempt->is_preview)
                                    <flux:button wire:click="startAgain">{{ __('Take the lesson again') }}</flux:button>
                                @endif
                            </div>
                        </x-card>
                    @endif

                    @if ($progress !== null)
                        <x-progress :value="$progress" :label="__('Lesson progress')" />
                    @endif
                </div>
            </div>
        </div>
    @endif
</div>
