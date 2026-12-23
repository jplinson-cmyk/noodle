<div x-data x-on:page-shown.window="$nextTick(() => { $refs.top.focus(); $refs.top.scrollIntoView(); })">
    @include('livewire.quizzes.reports.header')

    <div x-ref="top" tabindex="-1" class="outline-none">
        @if ($question === null)
            @php $listed = $questions->filter(fn ($question, $slot) => ($counts[$slot]->waiting ?? 0) + ($counts[$slot]->marked ?? 0) > 0 || $question['type'] === 'essay'); @endphp

            @if ($listed->isEmpty())
                <x-empty-state icon="pencil-square" :title="__('No questions need a person to mark them')">{{ __('Every question in this quiz marks itself.') }}</x-empty-state>
            @else
                <h3 class="mb-3 text-xl font-bold">{{ __('Questions that need grading') }}</h3>
                <x-table :aria-label="__('Questions that need grading')">
                    <x-slot:head>
                        <th scope="col">{{ __('Question') }}</th>
                        <th scope="col">{{ __('Question name') }}</th>
                        <th scope="col">{{ __('To grade') }}</th>
                        <th scope="col">{{ __('Graded by a person') }}</th>
                        <th scope="col">{{ __('Total') }}</th>
                    </x-slot:head>
                    @foreach ($listed as $slot => $row)
                        @php $count = $counts->get($slot); @endphp
                        <tr wire:key="question-{{ $slot }}">
                            <td>{{ $row['number'] }}</td>
                            <th scope="row">{{ $row['name'] }}</th>
                            <td>
                                {{ (int) ($count->waiting ?? 0) }}
                                @if (($count->waiting ?? 0) > 0)
                                    <button type="button" wire:click="open({{ $slot }})" class="ms-2 rounded-sm text-accent-content hover:underline">{{ trans_choice('{1}Grade 1 attempt|[2,*]Grade :count attempts', (int) $count->waiting) }}<span class="sr-only"> {{ __('for question :number', ['number' => $row['number']]) }}</span></button>
                                @endif
                            </td>
                            <td>
                                {{ (int) ($count->marked ?? 0) }}
                                @if (($count->marked ?? 0) > 0)
                                    <button type="button" wire:click="open({{ $slot }}, 'marked')" class="ms-2 rounded-sm text-accent-content hover:underline">{{ __('Change marks') }}<span class="sr-only"> {{ __('for question :number', ['number' => $row['number']]) }}</span></button>
                                @endif
                            </td>
                            <td>
                                {{ (int) ($count->total ?? 0) }}
                                @if (($count->total ?? 0) > 0)
                                    <button type="button" wire:click="open({{ $slot }}, 'all')" class="ms-2 rounded-sm text-accent-content hover:underline">{{ __('Show all') }}<span class="sr-only"> {{ __('for question :number', ['number' => $row['number']]) }}</span></button>
                                @endif
                            </td>
                        </tr>
                    @endforeach
                </x-table>
            @endif
        @else
            <p class="mb-3"><button type="button" wire:click="back" class="rounded-sm text-accent-content hover:underline">{{ __('Back to the list of questions') }}</button></p>
            <h3 class="text-xl font-bold wrap-anywhere">{{ __('Question :number: :name', ['number' => $question['number'], 'name' => $question['name']]) }}</h3>

            <div class="my-4 grid gap-4 sm:grid-cols-2 lg:max-w-2xl">
                <flux:select wire:model.live="which" :label="__('Attempts to grade')">
                    <option value="waiting">{{ __('Those that need a mark') }}</option>
                    <option value="marked">{{ __('Those graded by a person') }}</option>
                    <option value="all">{{ __('All attempts') }}</option>
                </flux:select>
                <flux:select wire:model.live="size" :label="__('Questions on each page')">
                    @foreach (\App\Livewire\Quizzes\Reports\ManualGrading::SIZES as $option)
                        <option value="{{ $option }}">{{ $option }}</option>
                    @endforeach
                </flux:select>
            </div>

            @if ($answers->isEmpty())
                <x-empty-state icon="check-circle" :title="__('Nothing to grade here')" />
            @else
                <p role="status" class="mb-3 text-muted">{{ __('Showing :from to :to of :total', ['from' => $answers->firstItem(), 'to' => $answers->lastItem(), 'total' => $answers->total()]) }}</p>

                <form wire:submit="save" class="space-y-6">
                    @foreach ($answers as $answer)
                        <section wire:key="answer-{{ $answer->id }}" aria-labelledby="who-{{ $answer->id }}" class="rounded-md border border-line bg-surface p-4">
                            <h4 id="who-{{ $answer->id }}" class="mb-3 font-bold">{{ __('Attempt :number by :name', ['number' => $answer->attempt->number, 'name' => $answer->attempt->user->name]) }}</h4>

                            <div class="rounded-md border border-accent/20 bg-accent-soft p-4">
                                @include('livewire.quizzes.question.review', ['question' => $answer->question, 'response' => $answer->response, 'key' => $answer->answer_key, 'show' => array_fill_keys(\App\Quizzes\ReviewOptions::WHAT, true), 'mine' => false])
                            </div>

                            <div class="mt-4 space-y-4">
                                <flux:textarea wire:model="marks.{{ $answer->id }}.comment" rows="4" :label="__('Comment')" />
                                <div class="max-w-40">
                                    <flux:input wire:model="marks.{{ $answer->id }}.points" inputmode="decimal" :label="__('Mark out of :max', ['max' => number_format((float) $answer->max_points, $decimals)])" />
                                </div>
                                @if ($answer->marker)
                                    <p class="text-sm text-muted">{{ __('Marked by :name', ['name' => $answer->marker->name]) }}</p>
                                @endif
                            </div>
                        </section>
                    @endforeach

                    <flux:button type="submit" variant="primary">{{ __('Save and go to next page') }}</flux:button>
                </form>

                <div class="mt-4"><flux:pagination :paginator="$answers" /></div>
            @endif
        @endif
    </div>
</div>
